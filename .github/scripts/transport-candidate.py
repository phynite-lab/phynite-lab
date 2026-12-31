"""Exercise the ordinary installer with a native candidate in an ephemeral copy.

The normal catalogue never accepts unqualified wheels. CI prepares a disposable
source tree containing exactly the current commit and leaves no binary artifact.
"""
from __future__ import annotations

import hashlib
import json
import os
from pathlib import Path
import platform
import subprocess
import sys
import zipfile


def candidate(wheel: Path, target: str, source: dict) -> dict:
    platform_tag = {'linux-x64': 'linux_x86_64', 'linux-arm64': 'linux_aarch64', 'darwin-x64': 'macosx_15_0_x86_64'}[target]
    tags = ['cp312', 'cp312', platform_tag]
    if wheel.name != f"boltztrap2-{source['version']}-{'-'.join(tags)}.whl" or wheel.is_symlink():
        raise ValueError('Unexpected native wheel name or ABI')
    with zipfile.ZipFile(wheel) as archive:
        member, = (item for item in archive.namelist() if item.startswith('BoltzTraP2/sphere/frontend.') and item.endswith('.so'))
        with archive.open(member) as binary:
            header = binary.read(20)
        if target == 'darwin-x64':
            valid = header[:8] == bytes.fromhex('cffaedfe07000001')  # Mach-O 64-bit x86_64
        else:
            machine = {'linux-x64': 62, 'linux-arm64': 183}[target]
            valid = header[:6] == b'\x7fELF\x02\x01' and int.from_bytes(header[18:20], 'little') == machine
        if not valid:
            raise ValueError('The transport kernel does not match the native architecture')
    return {'name': source['name'], 'version': source['version'], 'filename': wheel.name, 'tags': tags,
            'sha256': hashlib.sha256(wheel.read_bytes()).hexdigest(), 'sizeBytes': wheel.stat().st_size,
            'license': source['license']}


def main() -> None:
    target = os.environ['TARGET']
    workspace = Path(os.environ['GITHUB_WORKSPACE']).resolve(strict=True)
    temp = Path(os.environ['RUNNER_TEMP']).resolve(strict=True)
    root = temp / 'transport-check'
    if (target not in ('linux-arm64', 'linux-x64', 'darwin-x64') or root.is_symlink() or root.is_relative_to(workspace)
            or (root / '.git').exists() or os.geteuid() == 0):
        raise RuntimeError('Run unprivileged in a disposable copy outside the checkout')
    sys.path.insert(0, str(root))
    from backend.local_api.runtime import RuntimeManager, runtime_platform
    from backend.local_api.pseudopotentials import PseudopotentialManager
    from backend.local_api import transport_runtime
    if runtime_platform() != target or Path(transport_runtime.__file__).resolve().parents[2] != root:
        raise RuntimeError('Target or disposable source identity mismatch')
    manifest = root / 'backend/local_api/runtime-manifest.json'
    catalog = manifest.with_name('transport-manifest.json')
    if catalog.is_symlink() or catalog.resolve().parent != manifest.parent or catalog.stat().st_nlink != 1:
        raise RuntimeError('Refusing to edit a linked catalogue')
    data = root / 'qualification-data'
    data.mkdir()
    libs = PseudopotentialManager(data)
    runtime = RuntimeManager(data, manifest, installation_lock=libs.installation_lock)
    if not runtime.sandbox.probe()['available']:
        raise RuntimeError('Native isolation is mandatory')
    runtime.install('dft')
    output = root / 'build/transport' / target
    subprocess.run([sys.executable, '-I', str(root / 'scripts/build-transport.py'), '--qualification-dir',
                    str(data), '--output', str(output)], cwd=root, check=True)
    wheel, = output.glob('*.whl')
    lock = json.loads(catalog.read_text())
    record = candidate(wheel, target, lock['source'])
    print('Candidate awaiting validation', json.dumps(record), flush=True)
    approved = lock['targets'][target].get('qualifiedWheel')
    if approved is not None and record != approved:
        raise RuntimeError('The native rebuild differs from the reviewed wheel. Review the toolchain and source.')
    lock['targets'][target]['qualifiedWheel'] = record
    catalog.write_text(json.dumps(lock))
    if not runtime.begin_tool('btp', libs, ['qe']):
        raise RuntimeError('The transport installer did not start')
    with libs.installation_lock:
        if runtime.progress()['state'] != 'complete':
            raise RuntimeError(runtime.progress())
        status = runtime.status()
        if not status['transportAvailable']:
            raise RuntimeError({'reason': 'Transport readiness failed after installation',
                                'qe': bool(status['executables']['pw.x']),
                                'companion': 'PHYNITE_RUNTIME_PYTHON_TRANSPORT' in runtime.environment(),
                                'isolation': status['isolation']['available']})
    process = subprocess.run([sys.executable, '-I', str(root / 'scripts/qualify-transport.py'),
                              '--qualification-dir', str(data)], cwd=root, check=True, text=True, stdout=subprocess.PIPE)
    report = json.loads(process.stdout)
    if report['target'] != target or report['rows'] != 964:
        raise RuntimeError('Transport qualification did not produce the expected evidence')
    proof = {'commit': os.environ['GITHUB_SHA'], 'arch': platform.machine(), 'wheel': record, 'regression': report}
    evidence = json.dumps(proof, indent=2)
    print(evidence, flush=True)
    with Path(os.environ['GITHUB_STEP_SUMMARY']).open('a') as summary:
        summary.write(f'## {target} silicon regression passed\n\n```json\n{evidence}\n```\n')


if __name__ == '__main__':
    main()
