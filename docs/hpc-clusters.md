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

For QE calculations, compute nodes need Quantum ESPRESSO, the scheduler's MPI launcher, and Python 3.10+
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

## Qualifying a cluster for molecular dynamics

1. Save the profile with a simple absolute scratch path, the partition and account
   you intend to use. Choose an MPI launcher and a Python 3.10+ interpreter
   with NumPy and OVITO on the compute nodes. The cluster needs an MPI-enabled
   `lmp` or `lammps` on PATH. Use the cluster's modules or an absolute Python path.
   **Set up QE Python** covers QE dependencies only.
2. Open **LAMMPS on compute node** under the profile. Review the allocation and
   choose **Submit test job**. This spends resources on your cluster. The
   check uses one node, one MPI rank, 2 GiB and a five-minute wall limit.
   Discovery, login tests and loading a project never submit a check.
3. Phynite stages eight argon atoms, a built-in Lennard-Jones interaction
   (σ = 3.4 Å, ε = 0.0103 eV, cutoff = 8.5 Å), initial temperature 70 K,
   seed 91823 and ten 1 fs NVE steps. The check uses no project data. It verifies
   the scheduler exit, complete transfer, final 0.01 ps time, initial temperature,
   LAMMPS inventory, executed input and processor grid. This short integration
   check does not establish an equilibrium distribution or validate a material.
4. A **Verified** profile enables the MD simulation node. Select the qualified
   cluster in Canvas, review the CPU, RAM and walltime, then start the run.
   The queue and account must match the check. Changing the profile, approved
   runner or compute environment requires another check. A different binary,
   OVITO version or loaded module set causes execution to stop. One allocation
   runs per profile at a time.

Remote MD accepts generated version 2 Simple and Guided workflows. Raw commands,
manual directives, legacy recipes and MD analysis stay local. The compute node
receives the selected structure, workflow, required potential files and reviewed
runner code over SSH. Check your permission to transfer licensed potentials.
The web service receives no SSH key, user input, scientific files or log. Keep
your application open for timely polling and collection.

The desktop regenerates the LAMMPS input from the approved workflow, masses
and atom types. It checks the returned script, model metadata, hashes, stage
order, thermo samples and physical clock against the log. Local execution
evidence includes runtime fingerprints, numerical job ID, requested resources,
observed nodes and ranks, and available Slurm per-task CPU and memory settings.
OpenPBS node names are counted locally on the cluster and omitted from evidence.
A successful job establishes that the requested computation ran. Interpretation
and model validity remain separate scientific questions.

## Transfer and recovery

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

**Cancel** stops submission when possible. After submission, Phynite checks
the saved receipt and the live allocation name before asking Slurm or OpenPBS
to cancel. A request stays pending until the scheduler reports an end state.
If the job completed before cancellation, its output still requires validation.

An uncertain submission needs manual reconciliation. Inspect the private
receipt in the local workspace's `work/hpc` directory or
`work/qualification/<check-id>/receipts` for test jobs. Compare its scheduler
ID and job name with the cluster and retained scratch. A missing or invalid
receipt does not authorize a new submission. Restore an original receipt from
backup when available. For a node check, choose **Check saved receipt** to
resume polling without a submission. Never edit the receipt to mark a run successful or assign a job
number by guesswork. Unverified results stay separate from completed science.
Phynite never resubmits an uncertain job or automatically restarts the solver.

To exercise the transfer and restart paths without a cluster, run
`python scripts/check-cluster-md.py --prefix /path/to/managed/md/env`
with the desktop backend dependencies installed. The script probes the native
sandbox, launches a real local LAMMPS/OVITO calculation and uses in-process
SSH and scheduler fixtures. It checks a one-rank Slurm fixture and a two-rank
OpenPBS fixture, including corrupted artifacts. These checks cannot qualify
a remote profile.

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

**Set up QE Python** explicitly creates a private remote `$HOME/.phynite-venv`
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
