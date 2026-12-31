"""An optional, independently activated BoltzTraP2 companion for one exact DFT lock."""
from __future__ import annotations

import hashlib
import json
import os
from pathlib import Path
import platform
import re
import shutil
import subprocess
import tempfile
from urllib.parse import urlsplit

from .conda_runtime import _check_host, _install_wheels, _validate_wheel_archive, _verified_download
from .runtime import RuntimeInstallError, _relative, runtime_platform, transport_available

LIMIT = 512 * 1024**2
SETUP = "Install BoltzTraP2 in Tools (/workspace?view=modules&module=btp) before running local transport."


def _sha(path: Path) -> str:
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def _lock_sha(record: dict) -> str:
    return hashlib.sha256(json.dumps(record, sort_keys=True, separators=(",", ":")).encode()).hexdigest()


def package(root: Path, target: str, entry: dict) -> Path:
    wheel = entry.get("qualifiedWheel")
    if not wheel:
        raise RuntimeInstallError(f"BoltzTraP2 awaits native qualification on {target}.")
    if not re.fullmatch(r"boltztrap2-[a-zA-Z0-9_.-]+\.whl", wheel["filename"]):
        raise RuntimeInstallError("The native BoltzTraP2 filename is invalid.")
    candidate = root / "build" / "transport" / target / wheel["filename"]
    if not candidate.is_file():
        raise RuntimeInstallError(f"This build does not include the verified BoltzTraP2 package for {target}.")
    if candidate.is_symlink() or candidate.stat().st_size != wheel["sizeBytes"] or _sha(candidate) != wheel["sha256"]:
        raise RuntimeInstallError("The BoltzTraP2 package failed size or SHA-256 verification.")
    return candidate


def plan(manager, dft: dict, active: dict, *, system_qe: bool) -> tuple[dict, Path]:
    target = runtime_platform()
    path = manager.manifest_path and manager.manifest_path.with_name("transport-manifest.json")
    if not path or not path.is_file():
        raise RuntimeInstallError("This build does not include the BoltzTraP2 package catalogue.")
    lock = json.loads(path.read_text())
    entry = lock["targets"].get(target)
    if lock.get("schemaVersion") != 1 or not entry:
        raise RuntimeInstallError(f"No reviewed transport package exists for {target}.")
    artifact = package(Path(__file__).resolve().parents[2], target, entry)
    if target.startswith("darwin-") and int(platform.mac_ver()[0].split(".")[0]) < 15:
        raise RuntimeInstallError("BoltzTraP2 needs macOS 15 or later.")
    if system_qe and "dft" not in active:
        raise RuntimeInstallError("System QE detected. This package needs the matching Phynite QE and will not replace system QE.")
    _check_host(dft, target)
    if _lock_sha(dft) != entry["dftSha256"] or ("dft" in active and active["dft"].get("sha256") != entry["dftSha256"]):
        raise RuntimeInstallError("This QE version has no matching transport package. The installed version was preserved.")
    for record in entry["wheels"]:
        url = urlsplit(record["url"])
        name = record["filename"]
        if (url.scheme != "https" or url.netloc != "files.pythonhosted.org" or url.fragment or url.query
                or not url.path.startswith("/packages/") or name != url.path.rsplit("/", 1)[-1]
                or not re.fullmatch(r"[a-zA-Z0-9_.+-]+\.whl", name) or not record["license"]
                or not re.fullmatch(r"[a-f0-9]{64}", record["sha256"]) or not 0 < record["sizeBytes"] <= LIMIT):
            raise RuntimeInstallError("Invalid dependency in the BoltzTraP2 package lock.")
    return {**entry, "source": lock["source"]}, artifact


def requirements(manager, dft, installed, system_qe):
    try:
        entry, _ = plan(manager, dft, installed, system_qe=system_qe)
        return {"compatible": True, "downloadBytes": sum(item["sizeBytes"] for item in entry["wheels"]),
                "maxInstalledBytes": LIMIT, "version": entry["qualifiedWheel"]["version"]}
    except (RuntimeInstallError, OSError, ValueError, TypeError, KeyError) as error:
        return {"compatible": False, "reason": str(error)}


def interpreter(root: Path, active: dict, dft_python: str | None) -> str | None:
    """A companion cannot outlive its DFT binding or break unrelated solvers."""
    record = active.get("transport")
    if not dft_python or not isinstance(record, dict) or not record.get("dftSha256") or record["dftSha256"] != active.get("dft", {}).get("sha256"):
        return None
    try:
        release = root / str(_relative(record["directory"]))
        python = release / "env/bin/python"
        if (release.is_symlink() or not release.resolve().is_relative_to(root) or not python.is_file()
                or python.resolve() != Path(dft_python).resolve() or _sha(release / "transport-lock.json") != record["sha256"]):
            return None
        return str(python)
    except (OSError, KeyError, RuntimeInstallError):
        return None


def preflight(services) -> str | None:
    manager = getattr(services, "discovery_runtime", None)
    if manager is not None and transport_available(manager.environment(), manager.sandbox):
        return None
    return SETUP


def install(manager, entry: dict, artifact: Path) -> dict:
    active = manager._active()
    dft = active.get("dft", {})
    base = manager.environment().get("PHYNITE_RUNTIME_PYTHON_DFT")
    if dft.get("sha256") != entry["dftSha256"] or not base:
        raise RuntimeInstallError("The selected QE environment changed. Check Tools and retry.")
    if not manager.sandbox.probe()["available"]:
        raise RuntimeInstallError("BoltzTraP2 requires verified OS isolation.")
    if shutil.disk_usage(manager.root).free < LIMIT:
        raise RuntimeInstallError("At least 512 MiB of free space is required for BoltzTraP2.")
    # Venv paths are absolute. Build at the final location but expose nothing
    # to jobs until the import checks have passed and the pointer is durable.
    release = Path(tempfile.mkdtemp(prefix="transport-", dir=manager.root))
    try:
        downloads = release / ".downloads"
        downloads.mkdir()
        wheel = entry["qualifiedWheel"]
        bundled = downloads / wheel["filename"]
        shutil.copyfile(artifact, bundled)
        if bundled.stat().st_size != wheel["sizeBytes"] or _sha(bundled) != wheel["sha256"]:
            raise RuntimeInstallError("The BoltzTraP2 wheel changed during installation.")
        manager._advance_download(state="downloading", library=None, phase="transport")
        for record in entry["wheels"]:
            _verified_download(manager, record, downloads / record["filename"], manager._advance_download)
        manager._advance_download(state="verifying")
        wheels = [*entry["wheels"], wheel]
        for record in wheels:
            _validate_wheel_archive(record, downloads / record["filename"], LIMIT)
        manager._advance_download(state="installing", phase="unpacking")
        env = {"PATH": os.defpath, "HOME": str(release), "TMPDIR": str(release / ".tmp"),
               "MPLCONFIGDIR": str(release / ".mpl"), "OMP_NUM_THREADS": "1",
               "OPENBLAS_NUM_THREADS": "1", "PYTHONDONTWRITEBYTECODE": "1", "PYTHONNOUSERSITE": "1"}

        def run(*args):
            command = manager.sandbox.command(release, list(map(str, args)))
            result = subprocess.run(command, cwd=release, env=env, stdin=subprocess.DEVNULL, capture_output=True, timeout=120)
            if result.returncode:
                raise RuntimeInstallError("BoltzTraP2 setup failed in isolation. " + result.stderr.decode(errors="replace")[-500:])

        run(base, "-I", "-B", "-m", "venv", "--system-site-packages", "--without-pip", release / "env")
        inventory = _install_wheels(manager, release, wheels, env)
        python = release / "env/bin/python"
        manager._advance_download(state="verifying")
        run(python, "-I", "-B", "-c",
            "import pathlib,sys,BoltzTraP2,netCDF4,ase,cftime; from BoltzTraP2.sphere import frontend; "
            "from BoltzTraP2.io import _parse_ESPRESSO_bands; from BoltzTraP2.dft import DFTData; "
            "from BoltzTraP2.interface import btp2_main; "
            "ok=all(pathlib.Path(m.__file__).resolve().is_relative_to(sys.prefix) for m in (BoltzTraP2,frontend,netCDF4,ase,cftime)); "
            "sys.exit(0 if ok and all(map(callable,(_parse_ESPRESSO_bands,DFTData.bandana,btp2_main))) else 1)")
        if sum(path.stat().st_size for path in release.rglob("*") if path.is_file()) > LIMIT:
            raise RuntimeInstallError("The transport installation exceeds its reviewed size budget.")
        shutil.rmtree(downloads)
        lock = release / "transport-lock.json"
        lock.write_text(json.dumps(entry, sort_keys=True, indent=2))
        result = {"version": wheel["version"], "dftSha256": entry["dftSha256"], "directory": release.name,
                  "sha256": _sha(lock), "platform": runtime_platform(), "wheels": inventory}
        active["transport"] = result
        pending = release / ".active.pending.json"
        with pending.open("x") as output:
            json.dump(active, output, sort_keys=True)
            output.flush()
            os.fsync(output.fileno())
        os.replace(pending, manager.root / "active.json")
        return result
    except BaseException:
        shutil.rmtree(release, ignore_errors=True)
        raise
