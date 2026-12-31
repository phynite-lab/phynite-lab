# BoltzTraP2 transport

**Tools → BoltzTraP2 → Install** starts one cancellable download job. On a
clean host it sets up the matching managed QE, both missing SSSP PBE libraries
and the transport dependencies. With QE and the libraries present it downloads
only missing companion dependencies. A failed companion leaves QE and the
previously active companion intact. Retry uses the available QE and SSSP files.
Installation never changes a system QE or a different managed DFT version.
An existing transport installation can still be detected by its imports.

The worker selects the companion interpreter only for native thermoelectric
calculations. It inherits the matching immutable DFT Python packages. QE
executables, other workflows and remote HPC Python selection stay unchanged.
Local run review checks the required imports. The desktop requires working QE
and transport before offering the Canvas node. Disabling either tool removes
the node from Add node without erasing any existing graph.

## Package status

The reviewed [catalogue](../backend/local_api/transport-manifest.json) pins the
upstream GPL-3.0-or-later source, the DFT lock, build dependencies and runtime
wheels separately by platform. The app never compiles source or resolves
dependencies. It requires the exact qualified wheel in the build, correct OS,
matching DFT, verified sandbox and intact checksums. Native installation uses
offline pip with hash checking inside a separate versioned virtual environment.
Only after package identity and native imports pass does the active inventory
change. Old managed prefixes and their license notices remain intact.

| Target | Current evidence |
| --- | --- |
| darwin-arm64 | Built natively on macOS 27 with the 27 SDK, Apple Clang 21, CMake 4.4.3 and CPython 3.12.16. Wheel tags require at least macOS 15. Earlier OS versions have not been tested. |
| darwin-x64 | [Intel macOS 15.8.3](https://github.com/phynite-lab/phynite-lab/actions/runs/52881465296/job/163710976893) passed the native build, sandbox probes, installation and full silicon comparison. This qualifies the companion in a source checkout only. The Intel desktop package remains unreleased. |
| linux-arm64, linux-x64 | Reproducible native builds on Ubuntu 24.04 with glibc 2.39. [ARM64](https://github.com/phynite-lab/phynite-lab/actions/runs/52881465296/job/163710977318) and [x64](https://github.com/phynite-lab/phynite-lab/actions/runs/52881465296/job/163710977237) passed sandbox probes, installation and the silicon regression. WSL2 requires separate verification. |

[Upstream BoltzTraP2 26.3.1](https://pypi.org/project/BoltzTraP2/26.3.1/)
publishes source. The conda-forge catalogue offers Intel builds only. A package
listing or a cross-platform dependency solve cannot demonstrate that the
adapter and sandbox execute successfully. The tracked repository contains
source and metadata. The native wheel itself is an ignored build output.

## Native qualification in CI

The [native verification workflow](../.github/workflows/transport-qualification.yml)
runs on transport changes pushed to the preview branch. Each Ubuntu 24.04 or
Intel macOS 15 runner builds the candidate in a disposable copy of the committed
sources. Only that copy receives the candidate digest for the installer
test. The Linux jobs build the locked isolation bootstrap. All jobs require
their native sandbox probes and the silicon regression. A passing job records the commit, CPU,
wheel identity, SHA-256 digests and numerical checks in the log and job
summary. It never uploads binaries, edits the tracked catalogue, enables a
target or publishes a release. Review the evidence before adding a target.

## Build and verify a companion

Run on each native target with the documented local core build environment,
a C++ compiler and CMake. Use a temporary **empty** qualification workspace
outside your projects. The following preparation explicitly downloads the
approved DFT packages into that workspace. Set `py` to the Python executable
in your isolated builder environment.

```sh
py=.local-backend/venv/bin/python
work="$(mktemp -d)"
target="$("$py" -c 'from backend.local_api.runtime import runtime_platform; print(runtime_platform())')"
"$py" - "$work" <<'PY'
from pathlib import Path
import sys
from backend.local_api.runtime import RuntimeManager
RuntimeManager(Path(sys.argv[1]), Path("backend/local_api/runtime-manifest.json")).install("dft")
PY
"$py" scripts/build-transport.py --qualification-dir "$work" --output "$work/candidate"
```

The builder verifies the source and wheels before offline, sandboxed
compilation. It removes Cython build paths, includes upstream and vendored
license texts and writes a deterministic wheel inventory. Compare the printed
filename, byte count and SHA-256 against `targets[target].qualifiedWheel`.
A differing compiler or SDK may change the output. For an existing qualified
wheel, copy the exact match into `build/transport/$target/`. A different digest
must undergo fresh review. For a new candidate use an isolated release worktree
to record its filename, wheel tags, version, license, byte count and SHA-256
in the same field. Keep that candidate out of distributed builds until its
source, licenses, dynamic libraries, isolation and numerical checks pass.

After staging the wheel, test both an existing DFT install and a clean
workspace. The following command explicitly fetches the required SSSP
libraries and other missing dependencies into the selected temporary directory.

```sh
mkdir -p "build/transport/$target"
cp "$work"/candidate/*.whl "build/transport/$target/"
for path in "$work" "$(mktemp -d)"; do
  "$py" - "$path" <<'PY'
from pathlib import Path
import sys
from backend.local_api.runtime import RuntimeManager
from backend.local_api.pseudopotentials import PseudopotentialManager
root = Path(sys.argv[1])
libs = PseudopotentialManager(root)
runtime = RuntimeManager(root, Path("backend/local_api/runtime-manifest.json"),
                         installation_lock=libs.installation_lock)
if not runtime.begin_tool("btp", libs, []):
    raise RuntimeError("An installer is already running")
with libs.installation_lock:
    if runtime.progress()["state"] != "complete" or not runtime.status()["transportAvailable"]:
        raise RuntimeError(runtime.progress())
PY
  "$py" scripts/qualify-transport.py --qualification-dir "$path"
done
```

The native regression uses the pinned SSSP PBE Efficiency silicon potential,
30/240 Ry cutoffs, a 6×6×6 mesh and an explicit 300/400 K comparison. It
checks SCF convergence and energy, NSCF completion, interpolation, integration,
units and finite values. The [reference trace](../tests/fixtures/transport-si.trace.gz)
contains the original 964 rows produced by a native Apple Silicon run with
the pinned inputs above. The verifier requires exact column units and energy
and temperature grids. It compares all eight remaining columns at a relative
tolerance of 0.0001, preserving the original spot checks. Each changed column
reports its count and largest relative deviation with the zero-based row,
actual and reference values.

Apple Silicon and the [native Intel, Linux x64 and Linux ARM64 checks](https://github.com/phynite-lab/phynite-lab/actions/runs/52881465296)
matched all 9,640 printed values. The uncompressed traces shared
SHA-256 `3137e1c2b51ceb7ee28b7b0f5f53a1c029c760ffa5b8b62f4c8b296f5a53ee95`.
An [earlier Intel run](https://github.com/phynite-lab/phynite-lab/actions/runs/52879894975/job/163705766908)
built the same wheel with identical input and potential digests. It passed
the original spot checks with a different trace SHA-256
`d479c09974aa583710aa2709d92c116d7c06fc7680670e4de89c323185487819`.
Only the digest of that earlier trace was retained.
A [subsequent Intel run with the locked wheel](https://github.com/phynite-lab/phynite-lab/actions/runs/52883870743/job/163718964768)
reproduced the second digest. One of 9,640 values differed from the reference.
At zero-based row 430 (0.475233 Ry, 300 K), `N[e/uc]` was `1.06229e-07`
compared with `1.06230e-07`. The absolute difference was 1e-12 e/uc and
the relative difference was 9.41e-6, within the existing 1e-4 tolerance.
Both Linux targets matched the reference digest. The cause of the Intel
variation is unknown. Bitwise reproducibility across Intel runs has not
been established.

The regression tests the installed adapter. It does not establish convergence
for research use or independent physical validation. Sandboxed runs use
in-process queues, threads and a contiguous double buffer for the upstream
FFT worker. macOS Seatbelt denies POSIX named semaphores. On Linux,
the isolated /dev/shm is read-only. The sandbox policy, FFT
kernel and scientific parameters are unchanged.

## Package an already verified target

After generating the workflow compiler data, use
`python scripts/build-local-core.py --with-transport --output build/core`
to include the exact verified companion. Its license texts are added before
hashing the native notices. Check the resulting inventory and frozen core
with the normal release tests. Preserve corresponding source, licenses,
source offers and qualification reports with any distribution.

The default core build and release workflow omit the optional binary.
They require explicit preparation and selection for a transport release.
Running the builder, staging a preview or qualifying a target does not
publish a package, modify CI or deploy a service.
