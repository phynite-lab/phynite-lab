"""OpenSSH ControlMaster connection pooling for remote HPC cluster execution.

Manages the 5-phase SSH lifecycle (probe, cleanup, connect, execute, teardown)
and SFTP file transfers with proxyjump/bastion support and strict security boundaries.
"""
from __future__ import annotations

import hashlib
import math
import os
import re
import shlex
import subprocess
import tempfile
import threading
import time
import uuid
from contextlib import contextmanager
from pathlib import Path
from typing import Any

try:
    from .recovery import host_subprocess_env
except ImportError:
    from recovery import host_subprocess_env

_MAX_CONTROL_SOCKET_BYTES = 86

_SCRATCH_DETECT_SNIPPET = (
    'for _ph_d in "${SCRATCH:-}" "${SCRATCH_DIR:-}" "${WORK:-}" '
    '"/scratch/${USER:-$(id -un 2>/dev/null || :)}" '
    '"/scratch/users/${USER:-$(id -un 2>/dev/null || :)}"; do '
    'if [ -n "$_ph_d" ] && [ -d "$_ph_d" ] && [ -w "$_ph_d" ] && [ -x "$_ph_d" ]; then '
    'printf \'scratch_dir=%s\\n\' "$_ph_d"; break; fi; done; '
    'if [ -n "${HOME:-}" ] && [ -d "$HOME" ] && [ -w "$HOME" ] && [ -x "$HOME" ]; then '
    'printf \'home_dir=%s\\n\' "$HOME"; fi'
)


def _valid_remote_dir(value: Any) -> str | None:
    if not isinstance(value, str):
        return None
    cleaned = value.strip().rstrip("/")
    if not cleaned or not cleaned.startswith("/") or len(cleaned) > 1800:
        return None
    if ".." in cleaned.split("/") or any(ord(char) < 32 or ord(char) == 127 for char in cleaned):
        return None
    return cleaned


REQUIRED_PYTHON_MODULES = ("numpy", "scipy", "matplotlib", "seekpath", "spglib")
_PY_CHECK_CODE = "\n".join([
    "import importlib, sys",
    "missing = []",
    f"for name in {REQUIRED_PYTHON_MODULES!r}:",
    "    try:",
    "        importlib.import_module(name)",
    "    except Exception:",
    "        missing.append(name)",
    'print("%d.%d.%d|%s" % (sys.version_info[:3] + (",".join(missing),)))',
])
# Keep SSH arguments free of literal control characters; Python decodes these
# newlines only after the remote shell has passed the single argument.
_PY_CHECK_CODE = f"exec({_PY_CHECK_CODE!r})"

# Prefer cluster-wide shared HPC installations before user-managed $HOME envs.
PYTHON_CANDIDATE_GLOBS = (
    '/mgpfs/shared/apps/app/miniconda*/*/bin/python3',
    '/mgpfs/shared/apps/app/miniforge*/*/bin/python3',
    '/mgpfs/shared/apps/app/anaconda*/*/bin/python3',
    '/mgpfs/apps/*/apps/miniconda*/*/bin/python3',
    '/mgpfs/apps/*/apps/miniforge*/*/bin/python3',
    '/mgpfs/apps/*/apps/anaconda*/*/bin/python3',
    '/opt/conda/bin/python3',
    '/opt/conda/envs/*/bin/python3',
    '"${HOME:-}"/miniconda3/envs/*/bin/python3',
    '"${HOME:-}"/.conda/envs/*/bin/python3',
    '"${HOME:-}"/anaconda3/envs/*/bin/python3',
    '"${HOME:-}"/miniforge3/envs/*/bin/python3',
)


def _valid_remote_executable(value: Any) -> str | None:
    path = _valid_remote_dir(value)
    if not path or any(char.isspace() or char in "\"'\\$`;&|()<>{}" for char in path):
        return None
    return path


def _version_at_least(version: str, minimum: tuple[int, int] = (3, 10)) -> bool:
    parts = []
    for piece in version.split(".")[:2]:
        try:
            parts.append(int(piece))
        except ValueError:
            return False
    return tuple(parts) >= minimum


def _suggested_scratch_root(scratch_dir: Any, home_dir: Any) -> str | None:
    base = _valid_remote_dir(scratch_dir) or _valid_remote_dir(home_dir)
    if not base:
        return None
    return base if base.endswith("/phynite-work") else f"{base}/phynite-work"


def _extract_framed_records(output: str, begin: str, end: str, allowed_keys: set[str]) -> dict[str, str] | None:
    lines = [line.strip() for line in output.splitlines()]
    if begin not in lines or end not in lines or lines.index(end) <= lines.index(begin):
        return None
    records: dict[str, str] = {}
    for line in lines[lines.index(begin) + 1:lines.index(end)]:
        key, separator, value = line.partition("=")
        if separator and key in allowed_keys:
            records[key] = value
    return records


def _prepare_control_dir(candidate: Path) -> Path:
    control_root = candidate.expanduser()
    if control_root.exists() and control_root.is_symlink():
        raise HpcSshError("SSH control directory cannot be a symlink")
    control_root.mkdir(mode=0o700, parents=True, exist_ok=True)
    resolved = control_root.resolve()
    if not resolved.is_dir():
        raise HpcSshError("SSH control directory is not a private directory")
    if hasattr(os, "getuid") and resolved.stat().st_uid != os.getuid():
        raise HpcSshError("SSH control directory is owned by another user")
    try:
        resolved.chmod(0o700)
    except OSError as exc:
        raise HpcSshError("SSH control directory permissions could not be restricted") from exc
    return resolved


def _default_control_root() -> Path:
    configured = os.environ.get("PHYNITE_SSH_SOCKET_DIR")
    if configured:
        return Path(configured)
    preferred = Path("/tmp/phynite-hpc-ssh")
    if hasattr(os, "getuid") and preferred.exists():
        try:
            if preferred.is_symlink() or preferred.lstat().st_uid != os.getuid():
                return Path(f"/tmp/phynite-ssh-{os.getuid()}")
        except OSError:
            return Path(f"/tmp/phynite-ssh-{os.getuid()}")
    return preferred


class HpcSshError(RuntimeError):
    pass


def _deadline(timeout: float) -> float:
    if not isinstance(timeout, (int, float)) or not math.isfinite(timeout) or timeout <= 0:
        raise HpcSshError("SSH timeout must be finite and positive")
    return time.monotonic() + timeout


def _remaining(deadline: float) -> float:
    remaining = deadline - time.monotonic()
    if remaining <= 0:
        raise HpcSshError("SSH operation timed out")
    return remaining


class HpcSshConnection:
    """Manages an isolated OpenSSH ControlMaster socket for an HPC login node."""

    def __init__(
        self,
        host: str,
        username: str,
        port: int = 22,
        private_key_path: str | Path | None = None,
        bastion_host: str | None = None,
        bastion_port: int = 22,
        bastion_user: str | None = None,
        control_dir: Path | None = None,
        bastion_identity_file: str | None = None,
    ) -> None:
        if not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9_.-]{0,253}", host):
            raise HpcSshError(f"Invalid host: {host}")
        if not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9_.@-]{0,63}", username):
            raise HpcSshError(f"Invalid username: {username}")
        if not 1 <= port <= 65535:
            raise HpcSshError(f"Invalid port: {port}")

        self.host = host
        self.username = username
        self.port = port
        if private_key_path is not None:
            raw_key = Path(private_key_path).expanduser()
            if not raw_key.is_absolute() or ".." in raw_key.parts:
                raise HpcSshError("Private key path must be absolute and free of traversal")
            if raw_key.is_symlink():
                raise HpcSshError("Private key path cannot be a symlink")
            self.private_key_path = raw_key
        else:
            self.private_key_path = None
        if bastion_host is not None and not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9_.-]{0,253}", bastion_host):
            raise HpcSshError(f"Invalid bastion host: {bastion_host}")
        if not 1 <= bastion_port <= 65535:
            raise HpcSshError(f"Invalid bastion port: {bastion_port}")
        if bastion_user is not None and not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9_.@-]{0,63}", bastion_user):
            raise HpcSshError(f"Invalid bastion username: {bastion_user}")
        if bastion_identity_file and not re.fullmatch(r"~/\.ssh/(?:[A-Za-z0-9_-][A-Za-z0-9_.-]{0,127}/){0,6}[A-Za-z0-9_-][A-Za-z0-9_.-]{0,127}", bastion_identity_file):
            raise HpcSshError("Invalid jump host identity reference")
        self.bastion_host = bastion_host
        self.bastion_port = bastion_port
        self.bastion_user = bastion_user

        for path in (self.private_key_path, Path(bastion_identity_file).expanduser() if bastion_identity_file else None):
            if not path:
                continue
            if path.is_symlink() or not path.is_file() or any(parent.is_symlink() for parent in path.parents):
                raise HpcSshError("Private key missing or reached through a symlink")
            if path.stat().st_mode & 0o077 or path.stat().st_uid != os.getuid():
                raise HpcSshError("Private key permissions must be owner-only")

        # Deterministic control socket path based on connection signature
        signature = f"isolated:{username}@{host}:{port}|identity:{self.private_key_path}"
        if bastion_host:
            signature += f"|jump:{bastion_user or username}@{bastion_host}:{bastion_port}|identity:{bastion_identity_file}"
        socket_hash = hashlib.sha256(signature.encode()).hexdigest()[:16]

        self.control_dir = _prepare_control_dir(control_dir or _default_control_root())
        socket_path = self.control_dir / f"phynite-ssh-{socket_hash}.sock"
        if len(str(socket_path).encode("utf-8")) > _MAX_CONTROL_SOCKET_BYTES:
            socket_path = self.control_dir / f"s-{socket_hash[:12]}.sock"
        if len(str(socket_path).encode("utf-8")) > _MAX_CONTROL_SOCKET_BYTES:
            self.control_dir = _prepare_control_dir(_default_control_root())
            socket_path = self.control_dir / f"phynite-ssh-{socket_hash}.sock"
            if len(str(socket_path).encode("utf-8")) > _MAX_CONTROL_SOCKET_BYTES:
                socket_path = self.control_dir / f"s-{socket_hash[:12]}.sock"
        if len(str(socket_path).encode("utf-8")) > _MAX_CONTROL_SOCKET_BYTES:
            raise HpcSshError(f"SSH control socket path exceeds Unix socket length limit: {socket_path}")
        self.config_path = os.devnull
        if self.bastion_host:
            # OpenSSH forwards -F to ProxyJump, but not the destination's -o
            # arguments. Use a private, generated config for both invocations.
            # The path becomes part of OpenSSH's implicit jump shell command.
            if not re.fullmatch(r"[A-Za-z0-9_./-]+", str(self.control_dir)):
                raise HpcSshError("Unsafe SSH jump control directory")
            self.config_path = str(socket_path.with_suffix(".conf"))
            with tempfile.NamedTemporaryFile(mode="w", dir=self.control_dir, delete=False) as config:
                config.write("Host *\n  BatchMode yes\n  StrictHostKeyChecking yes\n  ConnectTimeout 15\n"
                             "  ForwardAgent no\n  UpdateHostKeys no\n  PreferredAuthentications publickey\n")
                config.write(f"Host {self.bastion_host}\n")
                if bastion_identity_file:
                    config.write(f"  IdentityFile {bastion_identity_file}\n  IdentitiesOnly yes\n")
                else:
                    config.write("  IdentityFile none\n")
            os.replace(config.name, self.config_path)
        self.socket_path = socket_path
        self.lock_path = self.socket_path.with_suffix(".lock")
        key = str(self.socket_path)
        with self._locks_guard:
            self._locks.setdefault(key, threading.RLock())
        self._lock = self._locks[key]

    @property
    def target(self) -> str:
        return f"{self.username}@{self.host}"

    def _run_ssh_tool(self, cmd: list[str], *, input: str | None = None, timeout: float = 60) -> subprocess.CompletedProcess[str]:
        try:
            return subprocess.run(cmd, input=input, capture_output=True, text=True, timeout=timeout, env=host_subprocess_env())
        except subprocess.TimeoutExpired as exc:
            raise HpcSshError("SSH operation timed out") from exc
        except OSError as exc:
            raise HpcSshError(f"Could not run {cmd[0]}: {exc.strerror}") from exc

    def _base_ssh_args(self, *, sftp: bool = False) -> list[str]:
        args = [
            "-F", self.config_path,
            "-o", "UpdateHostKeys=no",
            "-o", "PreferredAuthentications=publickey",
            "-P" if sftp else "-p", str(self.port),
            "-o", "BatchMode=yes",
            "-o", "StrictHostKeyChecking=yes",
            "-o", "ConnectTimeout=15",
            "-o", "ServerAliveInterval=30",
            "-o", "ServerAliveCountMax=3",
            *(["-o", f"ControlPath={self.socket_path}"] if sftp else ["-S", str(self.socket_path)]),
        ]
        if self.private_key_path:
            args.extend(["-i", str(self.private_key_path), "-o", "IdentitiesOnly=yes"])
        else:
            args.extend(["-o", "IdentityFile=none"])
        if self.bastion_host:
            bastion_target = f"{self.bastion_user or self.username}@{self.bastion_host}:{self.bastion_port}"
            args.extend(["-o", f"ProxyJump={bastion_target}"])
        return args

    def check_socket(self, timeout: float = 15) -> bool:
        """Check the ControlMaster without waiting indefinitely for mux I/O."""
        if not self.socket_path.exists() or self.socket_path.is_symlink():
            return False
        cmd = ["ssh", "-F", os.devnull, "-O", "check", "-S", str(self.socket_path), self.target]
        result = self._run_ssh_tool(cmd, timeout=timeout)
        return result.returncode == 0

    @contextmanager
    def _thread_lock(self, deadline: float):
        if not self._lock.acquire(timeout=_remaining(deadline)):
            raise HpcSshError("Timed out waiting for the SSH connection lock")
        try:
            yield
        finally:
            self._lock.release()

    @contextmanager
    def _cross_process_lock(self, timeout: float = 60):
        """Serialize master creation across workers within the caller's budget."""
        deadline = _deadline(timeout)
        if self.lock_path.is_symlink():
            raise HpcSshError("Refusing to use a symlink at the SSH control lock path")
        flags = os.O_WRONLY | os.O_CREAT | getattr(os, "O_NOFOLLOW", 0)
        try:
            descriptor = os.open(self.lock_path, flags, 0o600)
        except OSError as exc:
            raise HpcSshError("Could not open the SSH control lock") from exc
        acquired = False
        try:
            os.fchmod(descriptor, 0o600)
            try:
                import fcntl
            except ImportError:
                # SSH remains the authority on platforms without POSIX flock.
                fcntl = None
            if fcntl is not None:
                while True:
                    try:
                        fcntl.flock(descriptor, fcntl.LOCK_EX | fcntl.LOCK_NB)
                        acquired = True
                        break
                    except BlockingIOError:
                        time.sleep(min(0.05, _remaining(deadline)))
            yield
        except OSError as exc:
            raise HpcSshError("Could not acquire the SSH control lock") from exc
        finally:
            if acquired:
                fcntl.flock(descriptor, fcntl.LOCK_UN)
            os.close(descriptor)

    def _exit_socket_unlocked(self, deadline: float) -> None:
        if self.socket_path.is_symlink():
            raise HpcSshError("Refusing to remove a symlink at the SSH control socket path")
        if self.socket_path.exists():
            self._run_ssh_tool(["ssh", "-F", os.devnull, "-O", "exit", "-S", str(self.socket_path), self.target], timeout=_remaining(deadline))
            try:
                self.socket_path.unlink(missing_ok=True)
            except OSError:
                pass

    def exit_socket(self, timeout: float = 15) -> None:
        """Gracefully close a master within a finite lock and subprocess budget."""
        deadline = _deadline(timeout)
        with self._thread_lock(deadline), self._cross_process_lock(timeout=_remaining(deadline)):
            self._exit_socket_unlocked(deadline)

    def ensure_master(self, timeout: float = 60) -> None:
        """Establish the master; the budget includes both locks and all probes."""
        deadline = _deadline(timeout)
        with self._thread_lock(deadline), self._cross_process_lock(timeout=_remaining(deadline)):
            if self.check_socket(timeout=_remaining(deadline)):
                return
            self._exit_socket_unlocked(deadline)
            cmd = ["ssh", "-N", "-f", "-M", *self._base_ssh_args(), self.target]
            result = self._run_ssh_tool(cmd, timeout=_remaining(deadline))
            if result.returncode != 0:
                if "host key" in result.stderr.lower() or "identification has changed" in result.stderr.lower():
                    raise HpcSshError("SSH host key verification failed. Verify each host with your administrator first.")
                if "permission denied" in result.stderr.lower():
                    raise HpcSshError("SSH authentication failed. Check the user, agent or private key on each hop.")
                raise HpcSshError("SSH connection failed. Check the hosts, ports, verified host keys and authentication.")
            for _ in range(20):
                if self.socket_path.exists() and self.check_socket(timeout=_remaining(deadline)):
                    return
                time.sleep(min(0.1, _remaining(deadline)))
            raise HpcSshError(f"ControlMaster socket was not established within timeout at {self.socket_path}")

    def run_command(self, argv: list[str], timeout: float = 60) -> tuple[int, str, str]:
        """Run a remote command with a deadline covering bootstrap and execution."""
        if not isinstance(argv, list) or not argv or any(not isinstance(value, str) or not value or any(ord(char) < 32 or ord(char) == 127 for char in value) for value in argv):
            raise HpcSshError("Remote command argv is invalid")
        deadline = _deadline(timeout)
        try:
            self.ensure_master(timeout=_remaining(deadline))
            ssh_cmd = ["ssh", *self._base_ssh_args(), self.target, shlex.join(argv)]
            res = self._run_ssh_tool(ssh_cmd, timeout=_remaining(deadline))
            return res.returncode, res.stdout, res.stderr
        except subprocess.TimeoutExpired as exc:
            raise HpcSshError("SSH operation timed out") from exc

    def probe_connection(self, modules: list[str] | None = None, *, python_executable: str | None = None) -> dict[str, Any]:
        """Probe connection latency, SSH banner, and solver/scheduler/runtime availability."""
        safe_modules: list[str] = []
        if modules is not None and not isinstance(modules, list):
            raise HpcSshError("Environment modules are invalid; expected a list of module names.")
        for raw in modules or []:
            if not isinstance(raw, str):
                raise HpcSshError("Environment modules are invalid; expected module names.")
            value = raw.strip()
            # Match job execution: legacy purge entries are a no-op, never a reset.
            if value == "module purge":
                continue
            if value.startswith("module load "):
                value = value[len("module load "):].strip()
            if not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9_.+@:/-]{0,127}", value):
                raise HpcSshError("Environment modules must be safe module names.")
            if value not in safe_modules:
                safe_modules.append(value)

        safe_python: str | None = None
        if python_executable is not None and python_executable != "":
            safe_python = _valid_remote_executable(python_executable)
            if not safe_python:
                raise HpcSshError("Python executable path must be a safe absolute path.")

        t0 = time.perf_counter()
        code, stdout, stderr = self.run_command(["echo", "PHYNITE_HPC_PROBE_OK"], timeout=15)
        latency_ms = round((time.perf_counter() - t0) * 1000, 2)

        if code != 0 or "PHYNITE_HPC_PROBE_OK" not in stdout:
            return {
                "ok": False,
                "latencyMs": latency_ms,
                "error": stderr.strip() or f"Probe failed with exit code {code}",
                "solvers": {},
                "schedulers": {},
            }

        # Login shells can print MOTD both before and after our commands. Only
        # uniquely framed, explicitly labelled records describe capabilities.
        marker = "PHYNITE_HPC_" + uuid.uuid4().hex
        begin, end = marker + "_BEGIN", marker + "_END"
        commands = [f"printf '%s\\n' {shlex.quote(begin)}"]
        for name in safe_modules:
            failure = shlex.quote(marker + "_MODULE_ERROR=" + name)
            commands.append(f"if ! module load {shlex.quote(name)}; then printf '%s\\n' {failure}; exit 1; fi")
        for label, command in (("slurm", "sbatch"), ("pbs", "qsub"), ("qe", "pw.x"), ("lammps", "lmp"), ("srun", "srun")):
            commands.append(f"printf '%s=%s\\n' {label} \"$(command -v {command} 2>/dev/null || :)\"")
        commands.append('printf \'mpirun=%s\\n\' "$(command -v mpirun 2>/dev/null || :)"')
        commands.append('printf \'mpiexec=%s\\n\' "$(command -v mpiexec 2>/dev/null || :)"')
        commands.append(
            'if command -v srun >/dev/null 2>&1; then '
            'printf \'srun_mpi=%s\\n\' "$(srun --mpi=list 2>/dev/null | awk \'NR>1 && NF>0 {printf "%s%s", sep, $1; sep=","}\' || :)"; fi'
        )
        commands.append(
            '_ph_pw=$(command -v pw.x 2>/dev/null || :); '
            'if [ -n "$_ph_pw" ] && command -v ldd >/dev/null 2>&1; then '
            '_ph_ldd=$(ldd "$_ph_pw" 2>/dev/null || :); '
            'case "$_ph_ldd" in *libmpi.so.12*) printf \'qe_mpi=impi\\n\' ;; *libmpi.so.40*) printf \'qe_mpi=openmpi\\n\' ;; esac; fi'
        )
        target_py = shlex.quote(safe_python) if safe_python else '"$(command -v python3 2>/dev/null || :)"'
        commands.append(
            f'_ph_py={target_py}; '
            'printf \'py_bin=%s\\n\' "$_ph_py"; '
            '_ph_py_ok=0; '
            'if [ -n "$_ph_py" ] && [ -x "$_ph_py" ]; then '
            f'_ph_py_info=$("$_ph_py" -c {shlex.quote(_PY_CHECK_CODE)} 2>/dev/null || :); '
            'printf \'py_info=%s\\n\' "$_ph_py_info"; '
            'case "$_ph_py_info" in '
            '3.[1-9][0-9].*\\|*) '
            '_ph_py_miss=${_ph_py_info#*|}; '
            'if [ -z "$_ph_py_miss" ]; then _ph_py_ok=1; fi ;; '
            'esac; '
            'fi; '
            'if [ "$_ph_py_ok" != "1" ]; then '
            f'for _ph_cand in {" ".join(PYTHON_CANDIDATE_GLOBS)}; do '
            'if [ -x "$_ph_cand" ]; then '
            f'_ph_ci=$("$_ph_cand" -c {shlex.quote(_PY_CHECK_CODE)} 2>/dev/null || :); '
            'case "$_ph_ci" in 3.[1-9][0-9].*\\|*) '
            '_ph_cm=${_ph_ci#*|}; '
            'if [ -z "$_ph_cm" ]; then printf \'py_suggested=%s\\n\' "$_ph_cand"; printf \'py_suggested_info=%s\\n\' "$_ph_ci"; break; fi ;; '
            'esac; '
            'fi; '
            'done; '
            'fi'
        )
        commands.extend([_SCRATCH_DETECT_SNIPPET, "printf 'system=%s\\n' \"$(uname -srm)\"", f"printf '%s\\n' {shlex.quote(end)}"])
        probe_cmd = ["bash", "-lc" if safe_modules else "-c", "; ".join(commands)]
        if not safe_modules:
            probe_cmd[0] = "sh"
        code, probe_out, probe_err = self.run_command(probe_cmd, timeout=20)
        lines = [line.strip() for line in probe_out.splitlines()]

        def failure(message: str) -> dict[str, Any]:
            # Remote diagnostics are plain React text, bounded and stripped of
            # terminal escapes/control characters before crossing the API.
            detail = re.sub(r"\x1b\[[0-?]*[ -/]*[@-~]", "", probe_err)
            detail = "".join(char for char in detail if char.isprintable() or char in "\n\t").strip()[:2000]
            return {"ok": False, "latencyMs": latency_ms, "error": message + (f": {detail}" if detail else ""), "solvers": {}, "schedulers": {}}

        module_error = next((line.split("=", 1)[1] for line in lines if line.startswith(marker + "_MODULE_ERROR=")), None)
        if module_error:
            return failure(f"Failed to load environment module {module_error}")
        if code != 0:
            return failure(f"HPC environment probe failed with exit code {code}")
        records = _extract_framed_records(
            probe_out,
            begin,
            end,
            {
                "slurm", "pbs", "qe", "lammps", "system", "scratch_dir", "home_dir",
                "mpirun", "mpiexec", "srun", "srun_mpi", "qe_mpi",
                "py_bin", "py_info", "py_suggested", "py_suggested_info",
            },
        )
        if records is None:
            return failure("HPC environment probe returned incomplete output")
        if not {"slurm", "pbs", "qe", "lammps", "system"} <= set(records) or not records["system"]:
            return failure("HPC environment probe returned incomplete capability records")
        suggested_scratch = _suggested_scratch_root(records.get("scratch_dir"), records.get("home_dir"))

        result: dict[str, Any] = {
            "ok": True,
            "latencyMs": latency_ms,
            "system": records["system"],
            "schedulers": {"slurm": bool(records["slurm"]), "pbs": bool(records["pbs"])},
            "solvers": {"qe": records["qe"] or None, "lammps": records["lammps"] or None},
            **({"suggestedScratchRoot": suggested_scratch} if suggested_scratch else {}),
        }

        srun_plugins = [item.strip() for item in (records.get("srun_mpi") or "").split(",") if item.strip()]
        if records.get("mpirun") or records.get("mpiexec") or records.get("srun") or srun_plugins or records.get("qe_mpi"):
            result["mpi"] = {
                "srun": records.get("srun") or None,
                "mpirun": records.get("mpirun") or None,
                "mpiexec": records.get("mpiexec") or None,
                "srunPlugins": srun_plugins,
                "qeMpi": records.get("qe_mpi") or None,
            }

        py_bin = records.get("py_bin") or None
        py_info = records.get("py_info") or ""
        py_suggested = _valid_remote_executable(records.get("py_suggested"))
        if py_bin or py_suggested:
            version = ""
            missing: list[str] = []
            if "|" in py_info:
                version, raw_miss = py_info.split("|", 1)
                missing = [pkg for pkg in raw_miss.split(",") if pkg]
            version_ok = bool(version and _version_at_least(version))
            python_summary: dict[str, Any] = {
                "executable": py_bin,
                "version": version or None,
                "versionOk": version_ok,
                "packagesOk": bool(version_ok and "|" in py_info and not missing),
                "missingPackages": missing,
            }
            if py_suggested:
                python_summary["suggestedExecutable"] = py_suggested
                sug_info = records.get("py_suggested_info") or ""
                if "|" in sug_info:
                    python_summary["suggestedVersion"] = sug_info.split("|", 1)[0]
            result["python"] = python_summary

        return result

    def detect_scratch_root(self) -> str:
        """Detect a writable remote scratch or home work directory via SSH."""
        marker = "PHYNITE_SCRATCH_" + uuid.uuid4().hex
        begin, end = marker + "_BEGIN", marker + "_END"
        script = f"printf '%s\\n' {shlex.quote(begin)}; {_SCRATCH_DETECT_SNIPPET}; printf '%s\\n' {shlex.quote(end)}"
        for shell_cmd in (["bash", "-lc", script], ["sh", "-c", script]):
            code, out, _ = self.run_command(shell_cmd, timeout=15)
            if code != 0:
                continue
            records = _extract_framed_records(out, begin, end, {"scratch_dir", "home_dir"})
            if records is None:
                continue
            suggested = _suggested_scratch_root(records.get("scratch_dir"), records.get("home_dir"))
            if suggested:
                return suggested
        raise HpcSshError("Could not detect a writable scratch or home directory on the HPC cluster.")

    def check_writable_path(self, remote_path: str) -> bool:
        """Return whether remote_path or its nearest existing ancestor directory is writable."""
        if not _valid_remote_dir(remote_path):
            return False
        marker = "PHYNITE_WRITABLE_" + uuid.uuid4().hex
        begin, end = marker + "_BEGIN", marker + "_END"
        script = (
            f"printf '%s\\n' {shlex.quote(begin)}; "
            f"p={shlex.quote(remote_path)}; "
            "while [ -n \"$p\" ] && [ \"$p\" != \"/\" ] && [ ! -e \"$p\" ]; do p=$(dirname \"$p\"); done; "
            "if [ -n \"$p\" ] && [ \"$p\" != \"/\" ] && [ -d \"$p\" ] && [ -w \"$p\" ] && [ -x \"$p\" ]; "
            "then printf 'writable=1\\n'; else printf 'writable=0\\n'; fi; "
            f"printf '%s\\n' {shlex.quote(end)}"
        )
        code, out, _ = self.run_command(["sh", "-c", script], timeout=15)
        if code != 0:
            return False
        records = _extract_framed_records(out, begin, end, {"writable"})
        return bool(records and records.get("writable") == "1")

    def setup_python_venv(
        self,
        modules: list[str] | None = None,
        *,
        venv_path: str | None = None,
        base_python: str | None = None,
        packages: list[str] | None = None,
        timeout: float = 300,
    ) -> dict[str, Any]:
        """Automatically create and configure a Python virtual environment on the cluster.

        Installs scientific packages (numpy, scipy, matplotlib, seekpath, spglib, ase, pymatgen)
        into a dedicated venv and returns the verified pythonExecutable.
        """
        safe_modules: list[str] = []
        if modules is not None and not isinstance(modules, list):
            raise HpcSshError("Environment modules are invalid; expected a list of module names.")
        for raw in modules or []:
            if not isinstance(raw, str):
                raise HpcSshError("Environment modules are invalid; expected module names.")
            value = raw.strip()
            if value == "module purge":
                continue
            if value.startswith("module load "):
                value = value[len("module load "):].strip()
            if not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9_.+@:/-]{0,127}", value):
                raise HpcSshError("Environment modules must be safe module names.")
            if value not in safe_modules:
                safe_modules.append(value)

        allowed_packages = {"numpy", "scipy", "matplotlib", "seekpath", "spglib", "ase", "pymatgen"}
        if packages is not None and (not isinstance(packages, list) or not packages or any(not isinstance(p, str) or p not in allowed_packages for p in packages)):
            raise HpcSshError("Choose supported scientific packages for the managed venv.")
        target_packages = list(packages or ["numpy", "scipy", "matplotlib", "seekpath", "spglib", "ase", "pymatgen"])
        target_packages_str = " ".join(shlex.quote(p) for p in target_packages)
        check_modules_code = "\n".join([
            "import importlib, sys",
            "missing = []",
            f"for name in {target_packages!r}:",
            "    try:",
            "        importlib.import_module(name)",
            "    except Exception:",
            "        missing.append(name)",
            'print("%d.%d.%d|%s" % (sys.version_info[:3] + (",".join(missing),)))',
        ])
        check_modules_call = f"exec({check_modules_code!r})"

        marker = "PHYNITE_VENV_" + uuid.uuid4().hex
        begin, end = marker + "_BEGIN", marker + "_END"

        custom_venv = _valid_remote_executable(venv_path) if venv_path is not None else None
        custom_base = _valid_remote_executable(base_python) if base_python is not None else None
        if venv_path is not None and not custom_venv:
            raise HpcSshError("Venv path must be a safe absolute path.")
        if base_python is not None and not custom_base:
            raise HpcSshError("Base Python must be a safe absolute executable path.")

        script_lines = [
            f"printf '%s\\n' {shlex.quote(begin)}",
            "set -e",
            "umask 077",
        ]
        for name in safe_modules:
            script_lines.append(f"module load {shlex.quote(name)} >&2 || exit 1")

        script_lines.append('_ph_base=""')
        if custom_base:
            script_lines.append(
                f'if [ -x {shlex.quote(custom_base)} ] && {shlex.quote(custom_base)} -c "import sys; raise SystemExit(0 if sys.version_info >= (3, 10) else 1)" >/dev/null 2>&1; then\n'
                f'  _ph_base={shlex.quote(custom_base)}\n'
                'fi'
            )
        script_lines.append(
            'if [ -z "$_ph_base" ]; then\n'
            '  _ph_sys_py="$(command -v python3 2>/dev/null || :)"\n'
            '  if [ -n "$_ph_sys_py" ] && "$_ph_sys_py" -c "import sys; raise SystemExit(0 if sys.version_info >= (3, 10) else 1)" >/dev/null 2>&1; then\n'
            '    _ph_base="$_ph_sys_py"\n'
            '  else\n'
            f'    for _ph_c in {" ".join(PYTHON_CANDIDATE_GLOBS)}; do\n'
            '      if [ -x "$_ph_c" ] && "$_ph_c" -c "import sys; raise SystemExit(0 if sys.version_info >= (3, 10) else 1)" >/dev/null 2>&1; then\n'
            '        _ph_base="$_ph_c"\n'
            '        break\n'
            '      fi\n'
            '    done\n'
            '  fi\n'
            'fi\n'
            'if [ -z "$_ph_base" ] || [ ! -x "$_ph_base" ]; then\n'
            f'  printf \'error=%s\\n\' "No Python >= 3.10 executable found on cluster. Load a Python module or specify base python."\n'
            f'  printf \'%s\\n\' {shlex.quote(end)}\n'
            '  exit 0\n'
            'fi'
        )

        if custom_venv:
            script_lines.append(f'_ph_venv={shlex.quote(custom_venv)}')
        else:
            script_lines.append(
                'if [ -n "${HOME:-}" ] && [ -d "$HOME" ] && [ -w "$HOME" ]; then\n'
                '  _ph_venv="$HOME/.phynite-venv"\n'
                'else\n'
                '  printf \'%s\\n\' "Set a writable HOME or an explicit venv path." >&2\n'
                '  exit 1\n'
                'fi'
            )

        script_lines.extend([
            'if [ -L "$_ph_venv" ] || { [ -e "$_ph_venv" ] && [ ! -f "$_ph_venv/pyvenv.cfg" ]; }; then printf \'%s\\n\' "Refusing an unmanaged directory or symlink at the venv path." >&2; exit 1; fi',
            'mkdir -p "$(dirname "$_ph_venv")"',
            'if ! mkdir "$_ph_venv.phynite-setup.lock" 2>/dev/null; then printf \'%s\\n\' "Venv setup is already running, or its lock needs inspection." >&2; exit 1; fi',
            "trap 'rmdir \"$_ph_venv.phynite-setup.lock\"' EXIT",
        ])
        script_lines.append(
            'if [ -x "$_ph_venv/bin/python" ]; then\n'
            f'  _ph_check=$("$_ph_venv/bin/python" -c {shlex.quote(check_modules_call)} 2>/dev/null || :)\n'
            '  case "$_ph_check" in\n'
            '    3.[1-9][0-9].*\\|)\n'
            '      printf \'ok=1\\n\'\n'
            '      printf \'already_configured=1\\n\'\n'
            '      printf \'python_executable=%s/bin/python\\n\' "$_ph_venv"\n'
            '      printf \'venv_dir=%s\\n\' "$_ph_venv"\n'
            '      printf \'version=%s\\n\' "${_ph_check%%|*}"\n'
            f'      printf \'packages=%s\\n\' "{",".join(target_packages)}"\n'
            f'      printf \'%s\\n\' {shlex.quote(end)}\n'
            '      exit 0\n'
            '      ;;\n'
            '  esac\n'
            'fi'
        )

        script_lines.append(
            'mkdir -p "$(dirname "$_ph_venv")"\n'
            'if [ ! -x "$_ph_venv/bin/python" ]; then\n'
            '  "$_ph_base" -m venv "$_ph_venv" 2>&1 || virtualenv -p "$_ph_base" "$_ph_venv" 2>&1 || {\n'
            f'    printf \'error=%s\\n\' "Failed to create virtual environment using $_ph_base."\n'
            f'    printf \'%s\\n\' {shlex.quote(end)}\n'
            '    exit 0\n'
            '  }\n'
            'fi'
        )

        script_lines.append(
            f'"$_ph_venv/bin/python" -m pip install --disable-pip-version-check --no-input --timeout 30 --retries 1 --no-cache-dir {target_packages_str} >&2 || :\n'
            f'_ph_final_check=$("$_ph_venv/bin/python" -c {shlex.quote(check_modules_call)} 2>/dev/null || :)\n'
            'case "$_ph_final_check" in\n'
            '  3.[1-9][0-9].*\\|)\n'
            '    printf \'ok=1\\n\'\n'
            '    printf \'python_executable=%s/bin/python\\n\' "$_ph_venv"\n'
            '    printf \'venv_dir=%s\\n\' "$_ph_venv"\n'
            '    printf \'version=%s\\n\' "${_ph_final_check%%|*}"\n'
            f'    printf \'packages=%s\\n\' "{",".join(target_packages)}"\n'
            '    ;;\n'
            '  *\\|*)\n'
            '    _ph_miss="${_ph_final_check#*|}"\n'
            '    printf \'ok=0\\n\'\n'
            '    printf \'error=Could not install required packages: %s\\n\' "$_ph_miss"\n'
            '    printf \'missing_packages=%s\\n\' "$_ph_miss"\n'
            '    ;;\n'
            '  *)\n'
            '    printf \'ok=0\\n\'\n'
            '    printf \'error=%s\\n\' "Virtual environment verification failed."\n'
            '    ;;\n'
            'esac\n'
            f"printf '%s\\n' {shlex.quote(end)}"
        )

        full_script = "\n".join(script_lines)
        # Send this trusted generated script on stdin. Command arguments remain
        # single-line, as required by run_command's SSH boundary.
        deadline = _deadline(timeout)
        self.ensure_master(timeout=_remaining(deadline))
        command = shlex.join(["bash", "-ls" if safe_modules else "-s"])
        result = self._run_ssh_tool(
            ["ssh", *self._base_ssh_args(), self.target, command],
            input=full_script, timeout=_remaining(deadline),
        )
        code, out, err = result.returncode, result.stdout, result.stderr
        records = _extract_framed_records(
            out, begin, end,
            {"ok", "error", "python_executable", "venv_dir", "version", "packages", "missing_packages", "already_configured"}
        )
        if records is None:
            return {"ok": False, "error": f"Venv setup returned incomplete output: {err.strip()[:500] or out.strip()[:500]}"}
        if code == 0 and records.get("ok") == "1":
            executable = _valid_remote_executable(records.get("python_executable"))
            if not executable or not _version_at_least(records.get("version", "")):
                return {"ok": False, "error": "Venv setup returned an invalid Python executable or version."}
            return {
                "ok": True,
                "pythonExecutable": executable,
                "venvDir": records.get("venv_dir"),
                "version": records.get("version"),
                "packages": [p for p in (records.get("packages") or "").split(",") if p],
                "alreadyConfigured": records.get("already_configured") == "1",
            }
        return {
            "ok": False,
            "error": records.get("error", "Venv setup failed."),
            "missingPackages": [p for p in (records.get("missing_packages") or "").split(",") if p],
        }

    def _run_sftp_batch(self, batch: str, action: str, *, deadline: float) -> None:
        cmd = ["sftp", "-b", "-", *self._base_ssh_args(sftp=True), self.target]
        try:
            res = self._run_ssh_tool(cmd, input=batch, timeout=_remaining(deadline))
        except subprocess.TimeoutExpired as exc:
            raise HpcSshError(f"SFTP {action} timed out") from exc
        if res.returncode != 0:
            raise HpcSshError(f"SFTP {action} failed: {res.stderr.strip()}")

    def sftp_upload(self, local_path: Path, remote_path: str, timeout: float = 300) -> None:
        """Upload with a finite deadline including connection bootstrap."""
        self._validate_remote_path(remote_path)
        deadline = _deadline(timeout)
        self.ensure_master(timeout=_remaining(deadline))
        if not local_path.is_file():
            raise HpcSshError(f"Local file does not exist: {local_path}")
        self._run_sftp_batch(f"put {shlex.quote(str(local_path))} {shlex.quote(remote_path)}\n", "upload", deadline=deadline)

    def sftp_download(self, remote_path: str, local_path: Path, timeout: float = 300) -> None:
        """Download with a finite deadline including connection bootstrap."""
        self._validate_remote_path(remote_path)
        deadline = _deadline(timeout)
        self.ensure_master(timeout=_remaining(deadline))
        local_path.parent.mkdir(parents=True, exist_ok=True)
        self._run_sftp_batch(f"get {shlex.quote(remote_path)} {shlex.quote(str(local_path))}\n", "download", deadline=deadline)
    _locks: dict[str, threading.RLock] = {}
    _locks_guard = threading.Lock()


    @staticmethod
    def _validate_remote_path(value: str) -> None:
        parts = value.split("/") if isinstance(value, str) else []
        if not isinstance(value, str) or not value.startswith("/") or any(part in {".", ".."} for part in parts) or any(ord(char) < 32 or ord(char) == 127 for char in value):
            raise HpcSshError("Remote path must be absolute and free of traversal")
