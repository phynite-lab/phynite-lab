# Local HPC clusters

Open **Settings → Compute → Remote hosts** in the local application. **From SSH
config** lists supported literal host aliases from `~/.ssh/config` and shows the
resolved login and any jump host. Select **Import** to open an editable draft,
or **Add Cluster** to enter a Slurm or OpenPBS profile manually. Discovery, import
and save do not connect. The hosted application cannot store SSH profiles or run
probes.

Discovery reads static `HostName`, `User`, `Port`, a single `ProxyJump` and safe
`IdentityFile` references under `~/.ssh`. It reads neither private keys nor agent
identities. It supports global `Include` directives under `~/.ssh` with literal
directories and filename patterns for `.conf`, `.cfg`, `.config` and `config.*`
files. The scan stops at four nested includes, 32 files, 256 KiB and 128 aliases.
Symlinks, writable-by-others files and conditional commands are skipped. Review
partial imports carefully. Use manual settings for unsupported configurations.
Do not paste private key material. Choose the SSH agent or enter a private key
path on this computer.

The computer running Phynite needs OpenSSH (`ssh` and `sftp`). Establish and
verify host keys for both hops with your institution before testing. Phynite
isolates both hops from implicit OpenSSH configuration, uses batch public-key
authentication and enforces strict host-key checking. It will not run commands
from your SSH config.

Enter an absolute **Remote Scratch Root**, or select **Test connection** to check
for writable scratch or home storage over SSH. Saving requires a path. The test
also checks scheduler commands, QE, LAMMPS, MPI and Python on the login node.
Review missing requirements and correct the profile before submitting work.
The local service retains results for up to ten minutes in memory, keyed to the
saved profile checksum. Test again after editing settings or restarting the
service. A successful login cannot qualify a scientific job.

Compute nodes need Quantum ESPRESSO, the scheduler's MPI launcher, and Python 3.10+
with the scientific runner dependencies (`numpy`, `scipy`, `matplotlib`,
`seekpath`, and `spglib`). Transport calculations also need BoltzTraP2.
In **Environment Modules**, enter one module name per line, for example:

```text
intel/2024.0
impi/2021.11.0
mkl
materials/qe/7.2-impi
```

Phynite validates these as module names and loads them in login Bash shells for
the probe, scheduler submission/status commands, and remote job script. Do not
enter shell commands in this field. Match the site's MPI launcher and QE build.

The probe imports the required scientific packages, so an installed package with
broken native dependencies is reported as unavailable. Set **Python Executable**
to a compatible absolute path or load a scientific Python/Conda module, then probe
again. Automatic Python discovery invokes the chosen interpreter by absolute
path and preserves the module-selected MPI/QE search path. Both BoltzTraP2
stages and its reported package version use that same Python environment.
MPI ranks must use a separate `{ranks}` argument or `--ntasks={ranks}`; oversubscription is unsupported.
Login-node discovery does not establish compute-node availability.
Automatic band/phonon paths require working SeeK-path and spglib for the actual
structure; missing dependencies fail with an actionable error. An explicitly
selected manual path remains manual.

Choose **HPC Cluster** in a QE run configuration. Phynite freezes the profile
checksum, scheduler allocation, exact inputs and verified pseudopotentials;
the local worker stages the source-bound scientific runner over SSH. Keep the
local application running while the scheduler is queued or computing.
Native MD continues to use **Your computer**; remote LAMMPS is unavailable.

Results require a terminal scheduler status with a successful exit code, a
checksum-valid result inventory and positive scientific convergence evidence.
Harvest is limited to 256 MiB per file and 512 MiB per result set. Missing or
oversized required artifacts require manual reconciliation instead of partial
scientific success. Scratch and checkpoints remain on the cluster. Profile
updates retain workers for active jobs using older immutable snapshots.

After a local restart, a valid submitted receipt permits polling the existing
scheduler job after the old local lease expires, without submitting again.
A temporary heartbeat/status connection failure gets bounded read retries. If
monitoring is still unavailable, Phynite retains the active job and receipt and
resumes polling after reclaiming the local lease; it does not upload a failed
scientific result. SSH bootstrap, locks and transfers have finite deadlines.
Queue wait and monitoring slices do not consume the solver's scheduler walltime.
A valid saved HPC profile can queue work while its dispatcher starts, without
requiring the personal QE runtime to be ready.

Uncertain scheduler submission, invalid scientific results and cancellation
still require manual reconciliation. Inspect the
receipt in the local workspace's `work/hpc` directory, the scheduler job and
remote scratch before explicitly starting another run. Phynite never resubmits
an uncertain job or automatically restarts the solver.

## Reading a scheduled run

In **Compute** or **Runs**, open a job to see the latest scheduler observation
and up to 12 changes with UTC times. **Research context → Runs** retains the
same history with the local experiment. A dispatcher claiming a job marks the
start of its local lease. A queued job can still be waiting for resources,
priority, a dependency or a reservation. A cluster probe only inspects the
login node. Requested CPU and memory can differ from the resources allocated.

Phynite reads the exact allocation from Slurm accounting, then the live queue
or controller if needed. OpenPBS uses the requested job's JSON record. An
unknown state, missing exit code or stale reading cannot prove successful
execution. An observation more than two minutes old at the time of the
snapshot is marked stale. Repeated observations refresh the timestamp without
adding a transition. A successful scheduler exit starts result verification.
The result manifest, checksums and scientific outputs must also pass.

Only this computer sees the numeric scheduler ID and history. Research
monitoring shares the compute target and approved run fields. It omits
scheduler IDs, transition history, comments, hostnames and SSH configuration.

## Python setup and SCF state reuse

**Setup Venv** explicitly creates a private remote `$HOME/.phynite-venv`
and installs the displayed scientific packages. It requires writable home storage,
Python 3.10+ and access to the package index. Existing unmanaged directories and
symlinks are rejected. Concurrent setup is locked; a profile changed during setup
must be reloaded before the new interpreter can be applied. A successful login-node
setup does not qualify the compute nodes or a scientific calculation.

Canvas Bands accepts either a saved structure (SCF and Bands in one calculation)
or an SCF output (the shared model and immutable state are inherited). Each workflow
stage waits for verified upstream results and uses a separate scheduler allocation.
Single-allocation pipeline fusing and early dependent-job submission are unavailable.
An exact-checksummed retained SCF archive can be copied on the cluster to avoid
uploading that state again. Missing or changed retained archives fall back to the
verified local upload. Extraction and QE execution use private copies; upstream
scratch is never hardlinked into writable solver state.

The compute advisor gives qualitative hints from atom count, mesh and calculation
type. It does not estimate elapsed time or guarantee speedup. Resource checks,
cutoffs, bands, convergence, available hardware and queue conditions still apply.
