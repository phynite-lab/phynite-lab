"""Version-locked scientific runtime installation for the local desktop.

Only a server-owned manifest can select download URLs. A browser submits a
component name; it cannot supply an archive, checksum, executable, or URL.
"""
from __future__ import annotations

import contextlib
import fcntl
import hashlib
import json
import os
import platform
import re
import secrets
from concurrent.futures import CancelledError, Future
import shutil
import subprocess
import sys
import tarfile
import tempfile
import threading
import time
import urllib.request
from functools import lru_cache
from pathlib import Path, PurePosixPath
from typing import TYPE_CHECKING, Any, BinaryIO, Callable
from urllib.parse import urlsplit

from .sandbox import NativeSandbox, SandboxError
from .tls import verified_ssl_context as runtime_ssl_context


if TYPE_CHECKING:
    from .pseudopotentials import PseudopotentialManager

# Only these user-visible tools have reviewed local installers. BoltzTraP2
# availability is determined by an import check, never inferred from QE.
TOOL_COMPONENTS = {"btp": ("transport", "qe"), "qe": ("dft", "qe"), "lammps": ("md", "md-simulation"), "ovito": ("md", "md-analysis")}


class RuntimeInstallError(RuntimeError):
    pass


def runtime_platform() -> str:
    system = {"Darwin": "darwin", "Linux": "linux"}.get(platform.system())
    architecture = {"arm64": "arm64", "aarch64": "arm64", "x86_64": "x64", "AMD64": "x64"}.get(platform.machine())
    if not system or not architecture:
        raise RuntimeInstallError("Native compute supports macOS or Linux/WSL2 on ARM64 or x86-64.")
    return f"{system}-{architecture}"


def _relative(value: Any) -> PurePosixPath:
    if not isinstance(value, str) or not value or "\\" in value or "\0" in value or value.startswith("/"):
        raise RuntimeInstallError("Runtime archive contains an unsafe path.")
    path = PurePosixPath(value)
    if any(part in {"..", ""} for part in path.parts) or not path.parts:
        raise RuntimeInstallError("Runtime archive contains an unsafe path.")
    return path


class _PinnedRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        old, new = urlsplit(req.full_url), urlsplit(newurl)
        if (new.scheme, new.netloc) != (old.scheme, old.netloc):
            raise RuntimeInstallError("Runtime download redirected outside its approved origin.")
        return super().redirect_request(req, fp, code, msg, headers, newurl)


def _open(url: str) -> BinaryIO:
    opener = urllib.request.build_opener(_PinnedRedirect(), urllib.request.HTTPSHandler(context=runtime_ssl_context()))
    return opener.open(urllib.request.Request(url, headers={"User-Agent": "Phynite-Runtime-Installer"}), timeout=30)


def transport_available(environment: dict[str, str], sandbox: NativeSandbox | None = None) -> bool:
    """The transport adapter imports BoltzTraP2 in the DFT interpreter, independent of PATH."""
    python = environment.get("PHYNITE_RUNTIME_PYTHON_TRANSPORT") or environment.get("PHYNITE_RUNTIME_PYTHON_DFT") or environment.get("PHYNITE_RUNTIME_PYTHON")
    if not python:
        if getattr(sys, "frozen", False):
            return False
        python = sys.executable
    # Active runtime paths are release-specific. Polling status must not
    # repeatedly import the scientific stack while inspecting an open canvas.
    # A developer-managed interpreter can gain or lose a package in place.
    try:
        return _check_transport(python, environment["PATH"], int(time.monotonic() // 300),
                                sandbox if environment.get("PHYNITE_RUNTIME_PYTHON_TRANSPORT") else None)
    except (OSError, SandboxError, subprocess.SubprocessError):
        # Never cache a timeout as "missing" for five minutes on slow machines.
        return False


@lru_cache(maxsize=4)
def _check_transport(python: str, path: str, _interval: int, sandbox: NativeSandbox | None) -> bool:
    argv = [python, "-I", "-B", "-c",
            "from BoltzTraP2.io import _parse_ESPRESSO_bands; "
            "from BoltzTraP2.dft import DFTData; "
            "from BoltzTraP2.interface import btp2_main; "
            "raise SystemExit(0 if all(map(callable, (_parse_ESPRESSO_bands, DFTData.bandana, btp2_main))) else 1)"]
    # The companion imports matplotlib. Give cold font discovery the same
    # isolated home and thread limits as setup without touching user caches.
    with tempfile.TemporaryDirectory(prefix="transport-probe-") as temp:
        work = Path(temp).resolve()
        if sandbox is not None:
            argv = sandbox.command(work, argv)
        env = {"PATH": path, "HOME": str(work), "TMPDIR": str(work), "MPLCONFIGDIR": str(work / "mpl"),
               "OMP_NUM_THREADS": "1", "OPENBLAS_NUM_THREADS": "1"}
        result = subprocess.run(argv, cwd=work, env=env, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL,
                                stderr=subprocess.DEVNULL, timeout=45 if sandbox is not None else 10, check=False)
        return result.returncode == 0


class RuntimeManager:
    def __init__(self, data_dir: Path, manifest_path: Path | None = None, *, downloader: Callable[[str], BinaryIO] = _open, installation_lock: threading.Lock | None = None):
        self.data_dir = Path(data_dir).expanduser().resolve()
        self.root = self.data_dir / "runtimes"
        self.root.mkdir(mode=0o700, parents=True, exist_ok=True)
        if self.root.is_symlink():
            raise RuntimeInstallError("Runtime directory cannot be a symlink.")
        self.manifest_path = Path(manifest_path) if manifest_path else None
        self.downloader = downloader
        self._progress: dict[str, Any] = {"state": "idle", "component": None, "downloadedBytes": 0}
        self._progress_lock = threading.Lock()
        self._transport_probe: tuple[tuple[dict[str, str], int], Future[bool]] | None = None
        self._mutex = installation_lock or threading.Lock()
        self.sandbox = NativeSandbox(self.data_dir, (self.root,))

    def _manifest(self) -> dict[str, Any]:
        if not self.manifest_path:
            return {"schemaVersion": 1, "components": {}}
        try:
            manifest = json.loads(self.manifest_path.read_text(encoding="utf-8"))
        except (OSError, ValueError) as error:
            raise RuntimeInstallError("The approved runtime manifest is missing or invalid.") from error
        if manifest.get("schemaVersion") != 1 or not isinstance(manifest.get("components"), dict):
            raise RuntimeInstallError("Unsupported runtime manifest version.")
        return manifest

    def _active(self) -> dict[str, Any]:
        path = self.root / "active.json"
        try:
            value = json.loads(path.read_text(encoding="utf-8"))
            if not isinstance(value, dict):
                raise ValueError()
            return value
        except FileNotFoundError:
            return {}
        except (OSError, ValueError) as error:
            raise RuntimeInstallError("The installed runtime inventory is unreadable. Existing runtime files were retained.") from error

    def environment(self) -> dict[str, str]:
        paths: list[str] = []
        interpreters: dict[str, str] = {}
        inventory = self._active()
        for component, record in inventory.items():
            if component == "transport":
                continue
            if component not in {"dft", "md", "analysis"} or not isinstance(record, dict):
                raise RuntimeInstallError("The installed runtime inventory has an invalid component.")
            release = self.root / str(_relative(record.get("directory")))
            if not release.resolve().is_relative_to(self.root) or release.is_symlink():
                raise RuntimeInstallError("The installed runtime directory is unsafe.")
            for name, relative in record.get("executables", {}).items():
                path = (release / str(_relative(relative))).resolve()
                if not path.is_relative_to(release.resolve()) or not path.is_file() or not os.access(path, os.X_OK):
                    raise RuntimeInstallError("An installed runtime executable is missing or unsafe.")
                if str(path.parent) not in paths:
                    paths.append(str(path.parent))
                if name in {"python", "python3"}:
                    interpreters[component] = str(path)
        environment = {"PATH": os.pathsep.join([*paths, os.environ.get("PATH", os.defpath)])}
        for component, python in interpreters.items():
            environment[f"PHYNITE_RUNTIME_PYTHON_{component.upper()}"] = python
        if interpreters:
            environment["PHYNITE_RUNTIME_PYTHON"] = next(iter(interpreters.values()))
        if "transport" in inventory:
            from .transport_runtime import interpreter
            companion = interpreter(self.root, inventory, interpreters.get("dft"))
            if companion:
                environment["PHYNITE_RUNTIME_PYTHON_TRANSPORT"] = companion
        return environment

    def _transport_status(self, environment: dict[str, str]) -> dict[str, bool]:
        # The sandboxed import can take 45 s on a cold system. Inventory reads
        # must keep returning independent solver capabilities while it runs.
        key = (environment.copy(), int(time.monotonic() // 300))
        with self._progress_lock:
            if self._transport_probe and not self._transport_probe[1].done():
                return {"transportChecking": True}
            if self._transport_probe and self._transport_probe[0] == key:
                pending = self._transport_probe[1]
            else:
                pending = Future()

                def check():
                    try:
                        pending.set_result(transport_available(key[0], self.sandbox))
                    except Exception as error:
                        pending.set_exception(error)

                threading.Thread(target=check, name="transport-inventory", daemon=True).start()
                self._transport_probe = key, pending
        try:
            return {"transportAvailable": pending.result(timeout=0.05)}
        except TimeoutError:
            return {"transportChecking": True}
        finally:
            # Let the normal import cache distinguish a missing module from
            # a transient timeout. Never pin a negative answer in the UI.
            if pending.done() and (pending.exception() or not pending.result()):
                with self._progress_lock:
                    if self._transport_probe and self._transport_probe[1] is pending:
                        self._transport_probe = None

    def status(self) -> dict[str, Any]:
        manifest = self._manifest()
        target = runtime_platform()
        installed = self._active()
        environment = self.environment()
        binaries = {name: shutil.which(name, path=environment["PATH"]) for name in ("pw.x", "neb.x", "mpirun", "lmp", "lammps")}
        isolation = self.sandbox.probe()
        known = {name: builds[target] for name, builds in manifest["components"].items() if isinstance(builds, dict) and isinstance(builds.get(target), dict)}
        requirements = {}
        for name, entry in known.items():
            reason = ""
            if entry.get("format") == "conda-lock":
                from .conda_runtime import _check_host
                try:
                    _check_host(entry, target)
                except RuntimeInstallError as error:
                    reason = str(error)
                records = [entry.get("installer", {}), *entry.get("packages", []), *entry.get("wheels", [])]
                download_bytes = sum(record.get("sizeBytes", 0) for record in records if isinstance(record, dict) and type(record.get("sizeBytes", 0)) is int)
            else:
                download_bytes = entry.get("sizeBytes", 0)
            requirements[name] = {"downloadBytes": download_bytes, "maxInstalledBytes": entry.get("maxInstalledBytes", entry.get("unpackedBytes")), "minimumGlibc": entry.get("minimumGlibc"), "compatible": not reason, "reason": reason}
        from .transport_runtime import requirements as transport_requirements
        requirements["transport"] = transport_requirements(self, known.get("dft", {}), installed, bool(binaries["pw.x"]))
        available = [name for name, details in requirements.items() if details["compatible"]]
        qualification = {name: entry.get("qualificationStatus", "not-declared") for name, entry in known.items()}
        try:
            from ai_operator import runtime_self_check
        except ImportError:
            try:
                from backend.local_worker.ai_operator import runtime_self_check
            except ImportError:
                runtime_self_check = None
        selected_python = environment.get("PHYNITE_RUNTIME_PYTHON_DFT") or environment.get("PHYNITE_RUNTIME_PYTHON_ANALYSIS")
        agent = runtime_self_check(selected_python) if runtime_self_check else {"available": False, "message": "Versi aplikasi ini belum memiliki modul Discovery. Perbarui Phynite Lab untuk mengaktifkannya."}
        agent_manifest = self.manifest_path.with_name("agent-runtime-manifest.json") if self.manifest_path else None
        agent_contract = None
        if agent_manifest and agent_manifest.is_file():
            try:
                value = json.loads(agent_manifest.read_text(encoding="utf-8"))
                if isinstance(value, dict) and value.get("schemaVersion") == 1:
                    agent_contract = {"component": value.get("component"), "requiredImports": value.get("requiredImports"), "acceptance": value.get("acceptance")}
            except (OSError, ValueError):
                agent_contract = None
        transport = self._transport_status(environment) if binaries["pw.x"] else {"transportAvailable": False}
        return {"platform": target, **transport, "installed": installed, "availableComponents": available, "qualification": qualification, "requirements": requirements, "executables": binaries, "isolation": isolation, "progress": self.progress(), "downloadAvailable": bool(available), "agentRuntime": agent, "agentRuntimeContract": agent_contract}

    def progress(self) -> dict[str, Any]:
        with self._progress_lock:
            return dict(self._progress)

    def cancel_download(self, installation_id: str) -> bool:
        # A delayed click from an old tab cannot stop another installation.
        with self._progress_lock:
            if (self._progress.get("installationId") != installation_id or
                    not self._progress.get("tool") or self._progress["state"] != "downloading"):
                return False
            self._progress["state"] = "cancelling"
            return True

    def _advance_download(self, delta: int = 0, **update) -> None:
        # The last cancellable chunk and entry into verification share this lock.
        with self._progress_lock:
            if self._progress["state"] == "cancelling":
                raise CancelledError()
            self._progress["downloadedBytes"] += delta
            self._progress.update(update)

    def begin_tool(self, tool: str, libraries: PseudopotentialManager, capabilities: list[str]) -> bool:
        """Reserve before returning 202. A browser reload never owns or restarts the job."""
        component, capability = TOOL_COMPONENTS[tool]
        if not self._mutex.acquire(blocking=False):
            return False
        self._progress = {"state": "checking", "component": component, "tool": tool, "installationId": secrets.token_hex(16), "downloadedBytes": 0}

        def run():
            try:
                self._install_reserved(component, libraries if tool in {"qe", "btp"} else None,
                                       detected=capability in capabilities, analysis_only=tool == "ovito")
            except Exception:
                pass  # Status retains the failing step and native diagnostic.

        try:
            threading.Thread(target=run, daemon=True).start()
        except Exception as error:
            self._progress.update(state="failed", error=str(error)[:4096])
            self._mutex.release()
            raise
        return True

    def install(self, component: str) -> dict[str, Any]:
        """Component-only interface used by release qualification."""
        if component not in {"dft", "md", "analysis"}:
            raise RuntimeInstallError("Choose DFT, MD, or analysis from the approved runtime catalogue.")
        if not self._mutex.acquire(blocking=False):
            raise RuntimeInstallError("A tool installation is already in progress.")
        self._progress = {"state": "checking", "component": component, "downloadedBytes": 0}
        return self._install_reserved(component)

    def _install_reserved(self, component: str, libraries: PseudopotentialManager | None = None,
                          *, detected: bool = False, analysis_only: bool = False) -> dict[str, Any]:
        try:
            with (self.root / ".install.lock").open("a+b") as lock:
                try:
                    fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
                except BlockingIOError as error:
                    raise RuntimeInstallError("Another process is installing a tool.") from error
                pending = {}
                if libraries:
                    inventory = libraries.status()["libraries"]
                    for name in ("precision", "efficiency"):
                        item = inventory[name]
                        if item.get("error") and not item.get("totalElements"):
                            raise RuntimeInstallError(item["error"])
                        if not item["installed"]:
                            pending[name] = item["downloadBytes"]
                self._progress["totalBytes"] = sum(pending.values())
                if self._progress.get("tool"):
                    # Never replace a detected system solver or silently change
                    # an active version when finishing a partial installation.
                    self.environment()
                    active = self._active()
                    detected = detected or component in active or (analysis_only and "analysis" in active)
                transport = None
                if component == "transport":
                    from . import transport_runtime
                    environment = self.environment()
                    native_qe = bool(shutil.which("pw.x", path=environment["PATH"]))
                    if not native_qe or not transport_available(environment, self.sandbox):
                        if not self.sandbox.probe()["available"]:
                            raise RuntimeInstallError("BoltzTraP2 requires verified OS isolation.")
                        dft = self._manifest()["components"].get("dft", {}).get(runtime_platform(), {})
                        transport = transport_runtime.plan(self, dft, active, system_qe=native_qe)
                        self._progress["totalBytes"] += sum(item["sizeBytes"] for item in transport[0]["wheels"])
                        if "dft" not in active:
                            self._install("dft")
                    result = {"component": component}
                else:
                    result = {"component": component} if detected else self._install(component)
                for name in pending:
                    offset = self._progress["downloadedBytes"]
                    self._progress.update(state="checking", library=name)

                    def report(update, offset=offset):
                        self._advance_download(state=update["state"], downloadedBytes=offset + update["downloadedBytes"])

                    libraries.install_reserved(name, report)
                if transport:
                    result["installed"] = transport_runtime.install(self, *transport)
                self._progress["state"] = "complete"
                return result
        except Exception as error:
            # Keep the native qualification diagnostic, including missing library/import details.
            with self._progress_lock:
                if self._progress["state"] == "cancelling":
                    self._progress["state"] = "cancelled"
                else:
                    self._progress.update(state="failed", error=str(error)[:4096])
            raise
        finally:
            self._mutex.release()

    def _start_download(self, size: int, **details) -> None:
        # totalBytes already includes any missing SSSP archives. Each step
        # updates the same byte count, independent of unpacking and activation.
        self._advance_download(state="downloading", totalBytes=self._progress["totalBytes"] + size, **details)

    def _install(self, component: str) -> dict[str, Any]:
        target = runtime_platform()
        entry = self._manifest()["components"].get(component, {}).get(target)
        if not isinstance(entry, dict):
            raise RuntimeInstallError("No reviewed runtime archive is published for this component and platform. An installed native solver can still be detected.")
        if entry.get("format") == "conda-lock":
            from .conda_runtime import install_locked_runtime
            return install_locked_runtime(self, component, target, entry)
        url = urlsplit(str(entry.get("url", "")))
        if url.scheme != "https" or not url.hostname or url.username or url.password or url.fragment:
            raise RuntimeInstallError("Runtime archives must use an approved HTTPS URL.")
        version, digest = entry.get("version"), entry.get("sha256")
        size, unpacked = entry.get("sizeBytes"), entry.get("unpackedBytes")
        if not isinstance(version, str) or not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9._-]{0,79}", version) or not isinstance(digest, str) or not re.fullmatch(r"[a-f0-9]{64}", digest):
            raise RuntimeInstallError("Runtime version and SHA-256 must be locked in the manifest.")
        if type(size) is not int or type(unpacked) is not int or not 1 <= size <= 8 * 1024**3 or not 1 <= unpacked <= 32 * 1024**3:
            raise RuntimeInstallError("Runtime download and extraction sizes must be bounded.")
        executables = entry.get("executables")
        notices = entry.get("notices")
        if not isinstance(executables, dict) or not executables or not isinstance(notices, list) or not notices:
            raise RuntimeInstallError("Runtime manifests must identify executables and third-party notices.")
        for name, relative in executables.items():
            if not isinstance(name, str) or not re.fullmatch(r"[A-Za-z0-9._-]+", name):
                raise RuntimeInstallError("Runtime executable name is invalid.")
            _relative(relative)
        for notice in notices:
            _relative(notice)
        free = shutil.disk_usage(self.root).free
        if free < size + unpacked + 64 * 1024**2:
            raise RuntimeInstallError("Not enough free disk space to stage this runtime safely.")
        self._start_download(size)
        with tempfile.TemporaryDirectory(prefix=".staging-", dir=self.root) as temporary:
            staging = Path(temporary)
            archive = staging / "runtime.tar"
            sha = hashlib.sha256()
            with contextlib.closing(self.downloader(url.geturl())) as source, archive.open("xb") as output:
                received = 0
                while chunk := source.read(1024 * 1024):
                    received += len(chunk)
                    if received > size:
                        raise RuntimeInstallError("Runtime archive exceeds its reviewed download size.")
                    sha.update(chunk)
                    output.write(chunk)
                    self._advance_download(downloadedBytes=received)
                output.flush()
                os.fsync(output.fileno())
            self._advance_download(state="verifying")
            if received != size or sha.hexdigest() != digest:
                raise RuntimeInstallError("Runtime archive size or SHA-256 differs from the reviewed release. Existing runtime was retained.")
            self._progress["state"] = "extracting"
            destination = staging / "runtime"
            destination.mkdir()
            extracted = 0
            names: set[str] = set()
            with tarfile.open(archive, mode="r:*") as package:
                for index, member in enumerate(package):
                    if index > 100_000:
                        raise RuntimeInstallError("Runtime archive contains too many entries.")
                    relative = _relative(member.name)
                    name = str(relative)
                    if name in names or not (member.isfile() or member.isdir()) or member.mode & 0o6000:
                        raise RuntimeInstallError("Runtime archive contains duplicate paths, links, special files, or privileged modes.")
                    names.add(name)
                    if relative.suffix.lower() == ".upf":
                        raise RuntimeInstallError("Pseudopotentials must be installed separately with their own verified provenance and redistribution terms.")
                    path = destination / name
                    if member.isdir():
                        path.mkdir(parents=True, exist_ok=True)
                        continue
                    extracted += member.size
                    if extracted > unpacked:
                        raise RuntimeInstallError("Runtime archive expands beyond the reviewed size.")
                    path.parent.mkdir(parents=True, exist_ok=True)
                    with package.extractfile(member) as source, path.open("xb") as output:
                        shutil.copyfileobj(source, output, 1024 * 1024)
                    path.chmod(0o755 if member.mode & 0o111 else 0o644)
            if extracted != unpacked:
                raise RuntimeInstallError("Runtime contents differ from the reviewed extraction size.")
            for relative in executables.values():
                path = destination / str(_relative(relative))
                if not path.is_file() or not os.access(path, os.X_OK):
                    raise RuntimeInstallError("Runtime archive lacks a declared executable.")
            for relative in notices:
                if not (destination / str(_relative(relative))).is_file():
                    raise RuntimeInstallError("Runtime archive lacks a required third-party notice.")
            release_name = f"{component}-{target}-{version}-{digest[:16]}"
            release = self.root / release_name
            if release.exists():
                # Never activate potentially modified leftovers from an earlier
                # install merely because a directory happens to have its name.
                raise RuntimeInstallError("This runtime release already exists; inspect or remove the inactive release before reinstalling.")
            destination.rename(release)
            inventory = self._active()
            inventory[component] = {"version": version, "platform": target, "sha256": digest, "directory": release_name, "executables": executables, "notices": notices}
            pending = staging / "active.json"
            with pending.open("x", encoding="utf-8") as output:
                json.dump(inventory, output, sort_keys=True)
                output.flush()
                os.fsync(output.fileno())
            os.replace(pending, self.root / "active.json")
        return {"component": component, "installed": inventory[component]}
