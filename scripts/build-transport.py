"""Build a native BoltzTraP2 companion for review. Never run by the app."""
from __future__ import annotations

import argparse
import base64
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import tarfile
import tempfile
import zipfile

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from backend.local_api.conda_runtime import _verified_download
from backend.local_api.runtime import RuntimeManager, runtime_platform


def normalize(wheel: Path, source: Path, destination: Path) -> None:
    """Remove Cython's absolute build paths and retain vendored source notices."""
    with zipfile.ZipFile(wheel) as archive:
        entries = {path: archive.read(path) for path in archive.namelist()}
    record = next(path for path in entries if path.endswith('.dist-info/RECORD'))
    del entries[record]
    cpp = 'BoltzTraP2/sphere/frontend.cpp'
    entries[cpp] = re.sub(rb'/\* BEGIN: Cython Metadata.*?END: Cython Metadata \*/', b'', entries[cpp], flags=re.S)
    notices = record.rsplit('/', 1)[0] + '/licenses/'
    with tarfile.open(source) as archive:
        for item in archive:
            if re.fullmatch(r'[^/]+/external/[^/]+/COPYING(?:\.\w+)?', item.name) and item.isfile():
                entries[notices + item.name.split('/external/')[1]] = archive.extractfile(item).read()
    if not all(any(n.startswith(notices + name) for n in entries) for name in ('spglib-', 'eigen-')):
        raise ValueError('Missing upstream license notices')
    records = []
    for name, data in sorted(entries.items()):
        digest = base64.urlsafe_b64encode(hashlib.sha256(data).digest()).decode().rstrip('=')
        records.append(f'{name},sha256={digest},{len(data)}\n')
    entries[record] = (''.join(records) + record + ',,\n').encode()
    with zipfile.ZipFile(destination, 'x') as archive:
        for name, data in sorted(entries.items()):
            meta = zipfile.ZipInfo(name)
            meta.external_attr = 0o100644 << 16
            archive.writestr(meta, data, compress_type=zipfile.ZIP_DEFLATED)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--qualification-dir', required=True, type=Path, help='An isolated directory containing a reviewed DFT installation')
    parser.add_argument('--output', required=True, type=Path)
    args = parser.parse_args()
    target = runtime_platform()
    manifest = ROOT / 'backend/local_api'
    lock = json.loads((manifest / 'transport-manifest.json').read_text())
    entry = lock['targets'][target]
    manager = RuntimeManager(args.qualification_dir, manifest / 'runtime-manifest.json')
    if manager._active().get('dft', {}).get('sha256') != entry['dftSha256']:
        parser.error('Prepare the exact managed DFT runtime in a disposable workspace first.')
    python = Path(manager.environment()['PHYNITE_RUNTIME_PYTHON_DFT'])
    apple_env = {}
    if target.startswith('darwin'):
        # Prefer the standalone Command Line Tools already within /Library.
        # A Mac with only full Xcode needs its selected compiler and SDK as
        # explicit, read-only build inputs. Never extend the app's runtime policy.
        developer = Path('/Library/Developer/CommandLineTools')
        if not (developer / 'usr/bin/clang++').is_file():
            developer = Path(subprocess.check_output(['/usr/bin/xcode-select', '-p'], text=True).strip()).resolve(strict=True)
            if not re.fullmatch(r'/Applications/Xcode[0-9_.-]*\.app/Contents/Developer', str(developer)):
                parser.error('Select the standard Xcode or Command Line Tools for this build.')
            manager.sandbox.read_roots += (developer,)
        apple_env['DEVELOPER_DIR'] = str(developer)
        apple_env['SDKROOT'] = subprocess.check_output(['/usr/bin/xcrun', '--show-sdk-path'], text=True,
                                                       env={'PATH': os.defpath, **apple_env}).strip()
    if not manager.sandbox.probe()['available']:
        parser.error('OS isolation is required.')
    args.output.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix='build-transport-') as tmp:
        work = Path(tmp).resolve()
        source = work / lock['source']['url'].rsplit('/', 1)[-1]
        _verified_download(manager, lock['source'], source)
        wheels = []
        for record in entry['wheels'] + entry['buildWheels']:
            dest = work / record['filename']
            _verified_download(manager, record, dest)
            wheels.append(str(dest))
        # Do not fetch googletest from inside the upstream spglib build.
        toolchain = work / 'offline.cmake'
        toolchain.write_text('set(SPGLIB_WITH_TESTS OFF CACHE BOOL "" FORCE)\nset(FETCHCONTENT_FULLY_DISCONNECTED ON CACHE BOOL "" FORCE)\n')
        venv = work / 'env'
        cmake = shutil.which('cmake')
        if not cmake:
            parser.error('A native C++ toolchain and CMake are required on the build host.')
        env = {'PATH': os.pathsep.join([str(venv / 'bin'), str(python.parent), str(Path(cmake).parent), '/usr/bin', '/bin']),
               'HOME': tmp, 'TMPDIR': str(work / '.tmp'), 'SOURCE_DATE_EPOCH': '1774964119',
               'CMAKE_TOOLCHAIN_FILE': str(toolchain), 'CMAKE_BUILD_PARALLEL_LEVEL': '2',
               'OMP_NUM_THREADS': '1', 'OPENBLAS_NUM_THREADS': '1'}
        if target.startswith('darwin'):
            # The managed Python's default linker would encode its temporary
            # build prefix as an absolute LC_RPATH. Use the macOS SDK libc++.
            env.update(MACOSX_DEPLOYMENT_TARGET='15.0', CC='/usr/bin/clang', CXX='/usr/bin/clang++',
                       LDSHARED='/usr/bin/clang -bundle -undefined dynamic_lookup',
                       LDCXXSHARED='/usr/bin/clang++ -bundle -undefined dynamic_lookup',
                       CLANG_MODULE_CACHE_PATH=str(work / 'module-cache'), **apple_env)
        elif target.startswith('linux'):
            # The managed Python names conda cross-compilers in sysconfig.
            # Compile on the target with the runner's native GNU toolchain.
            env.update(CC='/usr/bin/gcc', CXX='/usr/bin/g++', LDSHARED='/usr/bin/gcc -shared',
                       LDCXXSHARED='/usr/bin/g++ -shared')
        def run(*command):
            subprocess.run(manager.sandbox.command(work, list(map(str, command))), cwd=work, env=env,
                           stdin=subprocess.DEVNULL, timeout=600, check=True)
        run(python, '-I', '-B', '-m', 'venv', '--without-pip', '--system-site-packages', venv)
        pip = [venv / 'bin/python', '-I', '-B', '-m', 'pip', '--isolated', '--disable-pip-version-check']
        run(*pip, 'install', '--no-index', '--no-cache-dir', '--no-deps', '--no-compile', *wheels)
        run(*pip, 'wheel', '--no-build-isolation', '--no-deps', '--no-index', '--no-cache-dir', '--wheel-dir', work / 'result', source)
        wheel, = (work / 'result').glob('boltztrap2-*.whl')
        with zipfile.ZipFile(wheel) as archive:
            kernel, = (path for path in archive.namelist() if path.startswith('BoltzTraP2/sphere/frontend.') and path.endswith('.so'))
            binary = archive.read(kernel)
            if any(os.fsencode(path) in binary for path in (work, manager.root)):
                parser.error('The native module contains a temporary build prefix.')
        result = args.output / wheel.name
        normalize(wheel, source, result)
        print(json.dumps({'platform': target, 'filename': result.name, 'sizeBytes': result.stat().st_size,
                          'sha256': hashlib.sha256(result.read_bytes()).hexdigest()}))


if __name__ == '__main__':
    main()
