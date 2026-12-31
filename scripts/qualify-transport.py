"""Run a pinned silicon integration regression inside a temporary native sandbox.

Use a disposable, isolated qualification workspace, never a research project.
No downloads, activation or modification of scientific inputs.
"""
from __future__ import annotations

import argparse
import json
import math
from pathlib import Path
import re
import shutil
import subprocess
import sys
import tempfile

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from backend.local_api.runtime import RuntimeManager, runtime_platform
from backend.local_api.transport_runtime import _sha

SI = "Si.pbe-n-rrkjus_psl.1.0.0.UPF"
SI_SHA = "ae3aefd0811f9499dbc4a72f1f9ae02ef4fc7f3568bf6f559b68668719c69e2b"
INPUT = """&CONTROL
 calculation='{mode}', prefix='si', outdir='./tmp', pseudo_dir='./'
/
&SYSTEM
 ibrav=2, celldm(1)=10.26, nat=2, ntyp=1, nbnd=8, ecutwfc=30.0, ecutrho=240.0,
 occupations='smearing', smearing='gaussian', degauss=0.002
/
&ELECTRONS
 conv_thr=1.0d-9
/
ATOMIC_SPECIES
 Si 28.0855 {si}
ATOMIC_POSITIONS alat
 Si 0.00 0.00 0.00
 Si 0.25 0.25 0.25
K_POINTS automatic
 6 6 6 0 0 0
"""

# Zero-based trace samples recorded before testing the installed companion.
# Tuple fields follow the upstream trace header, in Ry, K, V/K and 1/(ohm*m*s).
SAMPLES = {
    100: (0.0442436, 300, -2.96252e-05, 6.81268e20),
    401: (0.436052, 400, 4.25942e-05, 4.70692e19),
    700: (0.82786, 300, -2.94635e-05, 1.42997e21),
}


def check_trace(path: Path) -> int:
    header, *lines = path.read_text().splitlines()
    fields = header.split()
    if [fields[i] for i in (1, 2, 5, 6)] != ['Ef[Ry]', 'T[K]', 'S[V/K]', 'sigma/tau0[1/(ohm*m*s)]']:
        raise ValueError('Unexpected BoltzTraP2 units.')
    if len(lines) != 964:
        raise ValueError('Unexpected transport sample count.')
    for index, line in enumerate(lines):
        row = list(map(float, line.split()))
        if len(row) != 10 or not all(map(math.isfinite, row)) or row[1] != (300 if index % 2 == 0 else 400):
            raise ValueError(f'Invalid numerical evidence on row {index}.')
        if index in SAMPLES:
            values = (row[0], row[1], row[4], row[5])
            if not all(math.isclose(value, expected, rel_tol=1e-4) for value, expected in zip(values, SAMPLES[index])):
                raise ValueError(f'Transport sample {index} diverged from the silicon regression.')
    return len(lines)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--qualification-dir', type=Path, required=True)
    root = parser.parse_args().qualification_dir.resolve(strict=True)
    api = ROOT / 'backend/local_api'
    manager = RuntimeManager(root, api / 'runtime-manifest.json')
    runtime = manager.environment()
    python = runtime.get('PHYNITE_RUNTIME_PYTHON_TRANSPORT')
    active = manager._active()
    if not python or not manager.sandbox.probe()['available']:
        parser.error('Install the transport package in a verified disposable workspace first.')
    with tempfile.TemporaryDirectory(prefix="transport-check-") as temp:
        work = Path(temp).resolve()
        manager.sandbox.read_roots += (ROOT / 'backend',)
        shutil.copyfile(root / 'pseudopotentials/sssp-pbe-efficiency' / SI, work / SI)
        if _sha(work / SI) != SI_SHA:
            raise ValueError('The pinned SSSP Efficiency Si potential changed.')
        env = {'PATH': runtime['PATH'], 'HOME': str(work), 'TMPDIR': str(work / '.tmp'),
               'OMP_NUM_THREADS': '1', 'OPENBLAS_NUM_THREADS': '1', 'OMPI_MCA_btl': 'self,tcp',
               'OMPI_MCA_btl_tcp_if_include': 'lo0' if sys.platform == 'darwin' else 'lo',
               'MPLCONFIGDIR': str(work / 'mpl'), 'PYTHONDONTWRITEBYTECODE': '1',
               'PYTHONNOUSERSITE': '1', 'PHYNITE_EXECUTION_MODE': 'local-native-sandbox'}

        def run(*argv):
            result = subprocess.run(manager.sandbox.command(work, list(map(str, argv))), cwd=work, env=env,
                                    stdin=subprocess.DEVNULL, capture_output=True, text=True, timeout=180)
            if result.returncode:
                raise RuntimeError((result.stdout + result.stderr)[-2000:])
            return result.stdout

        pw = manager.root / active['dft']['directory'] / active['dft']['executables']['pw.x']
        for stage in ('scf', 'nscf'):
            (work / f'{stage}.in').write_text(INPUT.format(mode=stage, si=SI))
            output = run(pw, '-in', f'{stage}.in')
            if 'JOB DONE.' not in output or 'not converged' in output or 'convergence NOT achieved' in output:
                raise ValueError(f'{stage} did not complete successfully.')
            if stage == 'scf':
                match = re.search(r'!\s+total energy\s+=\s+(-?[0-9.]+) Ry', output)
                if not match or 'convergence has been achieved' not in output or abs(float(match[1]) + 22.83781539) > 1e-6:
                    raise ValueError('Silicon SCF convergence or energy failed.')
        adapter = ROOT / 'backend/compute/btp2_soc.py'
        run(python, adapter, 'interpolate', '-m', '3', '-e', '-0.2', '-E', '0.2', '-o', 'transport.bt2', 'tmp/si.save')
        run(python, adapter, 'integrate', 'transport.bt2', '300:401:100', '-b', '500', '-t')
        count = check_trace(work / 'transport.trace')
        files = [SI, 'scf.in', 'nscf.in', 'tmp/si.save/data-file-schema.xml', 'transport.trace']
        print(json.dumps({'target': runtime_platform(), 'rows': count,
                          'dftLockSha256': active['dft']['sha256'], 'transportLockSha256': active['transport']['sha256'],
                          'adapterSha256': _sha(adapter), 'sha256': {file: _sha(work / file) for file in files}}, indent=2))


if __name__ == '__main__':
    main()
