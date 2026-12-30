<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="public/brand/phynite-mark-light.png">
    <img src="public/brand/phynite-mark-dark.png" alt="Phynite Lab" width="80">
  </picture>
</p>

<h1 align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="public/brand/phynite-wordmark-light.png">
    <img src="public/brand/phynite-wordmark-dark.png" alt="Phynite Lab" width="280">
  </picture>
</h1>

<p align="center">
  <strong>A local workspace for computational materials science.</strong><br>
  Crystal structures, Quantum ESPRESSO DFT, LAMMPS molecular dynamics,<br>
  analysis and scientific figures in one open-source application.
</p>

<p align="center">
  <a href="https://www.npmjs.com/package/phynite-lab"><img src="https://img.shields.io/npm/v/phynite-lab?style=flat-square&amp;color=18181b" alt="npm version"></a>
  <a href="https://github.com/phynite-lab/phynite-lab/actions/workflows/ci.yml"><img src="https://github.com/phynite-lab/phynite-lab/actions/workflows/ci.yml/badge.svg?branch=main" alt="Local source checks"></a>
  <a href="https://nodejs.org/"><img src="https://img.shields.io/badge/Node.js-%E2%89%A522.13-417e38?style=flat-square" alt="Node.js 22.13 or later"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-AGPL--3.0--only-18181b?style=flat-square" alt="License: AGPL-3.0-only"></a>
</p>

<p align="center">
  <a href="#get-started">Get started</a> ·
  <a href="https://phynitelab.com/guide">User guide · EN / ID</a> ·
  <a href="https://github.com/phynite-lab/phynite-lab/releases">Releases</a> ·
  <a href="CONTRIBUTING.md">Contribute</a>
</p>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="public/docs/guide/structure-editor-desktop-dark.png">
  <img src="public/docs/guide/structure-editor-desktop-light.png" alt="Phynite Lab structure editor showing a silicon crystal in 3D, its unit cell and structure controls" width="1440">
</picture>

<p align="center"><sub>A silicon unit cell in the structure editor. Screenshots follow your GitHub theme.</sub></p>

## From structures to results

Connect a crystal structure to a Quantum ESPRESSO calculation or a LAMMPS
simulation on the workflow canvas. Keep the inputs, execution logs and results
in the same project, then pass the results to an analysis module.

| Work with | What you can do |
| --- | --- |
| Crystal structures | Import local files or search Materials Project. Inspect and edit structures in 3D and prepare primitive cells, conventional cells and supercells. |
| Quantum ESPRESSO | Configure DFT workflows for SCF, relaxation, bands, density of states, phonons and transport. |
| LAMMPS | Prepare guided or manual molecular dynamics runs, inspect trajectories and connect analysis modules. |
| Workflow canvas | Connect structures, calculations and analysis with explicit dependencies. |
| Results & figures | Inspect execution history, logs and artifacts; create scientific figures and export data. |
| HPC clusters | Submit QE jobs over SSH to Slurm or OpenPBS using your institution's installed scientific environment. |
| External agents | Choose an optional Phynite Lab text guide for Codex, Claude Code or Antigravity. |

<table>
  <tr>
    <th width="50%">Connect your workflow</th>
    <th width="50%">Configure a calculation</th>
  </tr>
  <tr>
    <td>
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset="public/docs/guide/workflow-canvas-desktop-dark.png">
        <img src="public/docs/guide/workflow-canvas-desktop-light.png" alt="Workflow canvas connecting silicon SCF and argon molecular dynamics setups" width="720">
      </picture>
    </td>
    <td>
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset="public/docs/guide/dft-configuration-desktop-dark.png">
        <img src="public/docs/guide/dft-configuration-desktop-light.png" alt="Quantum ESPRESSO configuration with accuracy, electronic method and numerical basis settings" width="720">
      </picture>
    </td>
  </tr>
</table>

The screenshots use the guide's silicon and argon teaching inputs. They show
draft setups with no computed results. For step-by-step instructions, read the
[user guide](https://phynitelab.com/guide) in English or Indonesian.

## Get started

Install [Node.js 22.13 or later](https://nodejs.org/), then run:

```sh
npm install -g phynite-lab
phynite-lab
```

The launcher opens the app in your browser at a loopback address and saves your
work in `~/.phynite-lab`. A complete published package includes the app and native
backend. You don't need Docker, a global Python installation, a source checkout
or a Cloud account. Leave npm optional dependencies enabled; npm uses them to
select the native package for your platform.

### Before your first calculation

1. In **Modules → Browse**, open **Quantum ESPRESSO** for DFT or **LAMMPS**
   for molecular dynamics. LAMMPS shares a runtime with **OVITO** for analysis.
   Where available, choose **Install**, check the target and disk budget, then
   **Install runtime**. Solver downloads are separate from npm installation.
2. Check **Modules → Runtimes** for readiness. For manual LAMMPS, verify
   **Modules → LAMMPS → Manual LAMMPS isolation**. Select potentials under their
   own licenses. For DFT, install the chosen pseudopotential library or supply
   the exact UPF files.
3. Review CPU, RAM and parallel jobs under **Settings → Compute**. Create a
   small reference calculation, select **Your computer** in the run review
   and inspect the final state, numerical output, execution log, provenance
   and checksums before moving to a larger workflow.

For the full setup and troubleshooting path, see
[install, update and diagnose](https://phynitelab.com/guide/npm-local-app).

<details>
<summary>Pseudopotentials and failed runs</summary>

For SSSP inputs, open **Modules → Quantum ESPRESSO → DFT pseudopotentials**
and install **Precision** or **Efficiency**. Downloads use the pinned official Materials Cloud release,
retain its license notices and are checked before activation. Installing a
library preserves your selected physical settings. You can also upload UPF files
without installing a library.

If a run fails, open the module's **Execution result** for the reason,
**Execution log** and retained artifacts. A setup or preflight failure happens
before the solver starts and has no solver output. A failure after startup has
an execution log and any retained artifacts; inspect the first solver error
before changing an input. Correct the issue and start a new run. Failed attempts
remain in history.

</details>

### Platforms

| Platform | Native package | Requirements |
| --- | --- | --- |
| macOS · Apple Silicon | `darwin-arm64` | Node.js ≥22.13 |
| Linux · x64 | `linux-x64` | Node.js ≥22.13, glibc ≥2.39, unprivileged user namespaces |
| Linux · ARM64 | `linux-arm64` | Node.js ≥22.13, glibc ≥2.39, unprivileged user namespaces |
| Windows · WSL2 | Linux x64 package | Run inside a compatible WSL2 Linux environment |

Linux packages include the verified bubblewrap sandbox. Check the matching
[release qualification evidence](docs/local-release-evidence.md) for the targets
tested for each version. Package availability alone does not verify a specific
Windows or Omarchy desktop. The [distribution guide](docs/local-distribution.md)
covers platform setup and caveats.

<details>
<summary>Launcher commands and updates</summary>

```sh
# Choose a port and workspace without opening the browser
phynite-lab --no-open --port 3000 --data-dir /path/to/workspace

# Inspect, stop or diagnose the default workspace
phynite-lab status
phynite-lab stop
phynite-lab doctor

# Stop the running app before updating, then launch it again
npm install -g phynite-lab@latest
```

For a custom workspace, pass the same `--data-dir` to `status`, `stop` and
`doctor`. Restarting the app or updating the package preserves saved data.

The launcher checks npm for updates in the background and displays a notice
when a newer version is available. It never installs updates automatically.
Successful checks are cached for up to six hours and failed/offline checks for
five minutes. You can keep working when the registry is unavailable.

</details>

## Local by default

Projects, inputs and results live on your computer, with SQLite for metadata and
files for artifacts. Local work needs no login. The hosted control plane is
maintained separately and is not required to build or run this application.

### Workspace in 0.1.37

Open a project on Canvas, inspect saved structures in **Materials**, check
runtime readiness in **Modules** and follow jobs in **Runs** and **Compute**.
The workspace **Labbook** is a local board. The **Labbook** tab inside a
project opens its versioned Notes editor. The [workspace guide](docs/workspace-experience.md)
covers these controls and how to try them from this checkout. Check your
installed version with `phynite-lab --version` if the menus differ.

The tour lets you select external agents and choose **Install selected** or
continue without them. You can also install a guide later from **Settings →
Privacy & session → External coding agents**. Each selected tool gets a text-only
`SKILL.md`. This grants no project access, configures no MCP server and starts
no sharing. The earlier AI backend remains for compatibility. There is no
embedded chat in this workspace.

### Optional Research monitoring

In builds that support Research, run `phynite-lab --research` or choose
**Settings → Account → Open Research workspace**. This launches a separate
workspace at `~/.phynite-lab-research` with its own project database, solver
installations and credentials. The original directory remains available with
`phynite-lab`. Use `phynite-lab status --research` and `phynite-lab stop --research`
for the separate process. For a development checkout, run
`npm run dev:local -- --research` to use `~/.phynite-lab-research-dev`.

1. In the Research workspace, choose **Continue with Google** on the
   welcome screen and approve the displayed code. Finish account setup at
   [Research](https://research.phynitelab.com/) if prompted.
2. Open **Settings → Account**. Sign-in alone sends no project data and
   does not enable monitoring or sync.
3. Select a workspace and local projects. **Share compute targets** defaults
   to off for new selections. Choose **Review monitoring**,
   verify the workspace, projects and permissions, then **Enable monitoring**.
   Members can see selected project names, current and future run types,
   timing, progress, status and
   the computer alias and connection. Inputs, results, paths and logs stay local.
4. Keep the application running for updates. **Stop sharing** removes the shared
   view after the server acknowledges the change. Offline removal waits for
   reconnection. Signing out pauses reporting and keeps the previous snapshot.
   Review selections again after sign-in to resume.

The profile is bound to the first Research identity you connect. For a different
identity, add `--data-dir` with an empty directory. Legacy sync queues and old
cloud balances are separate. Research does not resume those transfers.

Elapsed time advances while the scheduler verifies the active local process.
Otherwise it reflects the last reported timestamp. Local MD trajectory analysis
reports the percentage of selected frames processed. Jobs without a measured
progress signal show their status and timing only.

With **Share compute targets** enabled, members can see the selected destination
for each run when known, including runs already in the shared project. Labels
are limited to the local computer, Slurm and OpenPBS. A target identifies the
destination requested for a job. The scheduler may still be waiting for an
allocation. SSH details, cluster names and scheduler job IDs stay local.
Existing selections from 0.1.34 keep targets private. To change visibility,
set the checkbox for that workspace and review and confirm again.

**Share new prompts** remains available to manage earlier project chat grants.
Current and future team members may still see previously shared prompts.
To remove them while keeping run monitoring, clear the option and confirm
the updated review. Removal takes effect once Research acknowledges the change.
Phynite Lab does not collect prompts from external agents or their CLIs.

<details>
<summary>Storage, backups and large Quantum ESPRESSO runs</summary>

The default data directory is `~/.phynite-lab`; use `--data-dir` to choose another.
Local mode has no fixed 10 GB allowance or automatic seven-day cleanup. Available
disk is the practical limit. Export important projects and keep an independent
backup before deleting or replacing a workspace.

| Counted by local Storage | Not counted by local Storage |
| --- | --- |
| Inventoried project inputs, results, trajectories and archives | SQLite metadata, installed solvers, runtime/worker logs, browser cache and unrelated disk files |

QE `disk_io`, wavefunctions, `tmp/` and checkpoints can be much larger than final
output and may be needed for bands, DOS, phonons, projected workflows or external
interoperability. Keep them until every downstream workflow finishes. Preserve
the exact input, pseudopotential identity/checksum, provenance and state artifacts.

Wannier90 is an external/manual workflow unless a separately documented integration
is installed. See the [QE documentation](https://www.quantum-espresso.org/documentation/),
[Wannier90 documentation](https://wannier.org/documentation/) and
[storage and backup guide](https://phynitelab.com/guide/storage-backup).

Cloud storage has separate account quotas, retention and Trash rules.

</details>

## Documentation

The [complete user guide](https://phynitelab.com/guide) is available in English
and Indonesian, with downloadable Markdown copies and annotated screenshots.

| Looking for | Start here |
| --- | --- |
| Installation, updates and troubleshooting | [npm local app guide](https://phynitelab.com/guide/npm-local-app) |
| Materials Project and structure imports | [Structure import guide](docs/crystal-database.md) |
| SSH, Slurm and OpenPBS configuration | [Local HPC clusters](docs/hpc-clusters.md) |
| Workspace and external agents | [Workspace controls](docs/workspace-experience.md) · [External coding agents](docs/settings-preferences.md#external-coding-agents) |
| Preferences and local compute setup | [Settings reference](https://phynitelab.com/guide/settings-reference) |
| Local backups and optional project sync | [Storage & backup](https://phynitelab.com/guide/storage-backup) · [Cloud Sync](https://phynitelab.com/guide/cloud-sync) |
| Native packages, solvers and release evidence | [Local distribution](docs/local-distribution.md) · [Native runtimes](docs/native-runtime-releases.md) |

## Develop and contribute

Read [CONTRIBUTING.md](CONTRIBUTING.md) before opening a pull request. It covers
the development workflow, required checks and scientific evidence.

<details>
<summary>Build the local application from source</summary>

Source development needs Node.js and Python for the local backend. Python is not
required for end users of the complete npm package.

```sh
git clone https://github.com/phynite-lab/phynite-lab.git
cd phynite-lab
npm ci
npm run prepare:workflow
npm run build
python3 -m venv .local-backend/venv
.local-backend/venv/bin/python -m pip install -r scripts/local-core-requirements.txt
.local-backend/venv/bin/python scripts/build-local-core.py
```

After preparing the backend dependencies, start an isolated development preview:

```sh
npm run dev:local
```

The development workspace defaults to `~/.phynite-lab-dev`, separate from the
npm launcher's `~/.phynite-lab`. Each workspace has its own runtime installations;
installing solvers in one does not install them in the other. Use `--data-dir`
explicitly to select another workspace and stop its current instance first.

Releases are assembled and published manually. The
[distribution guide](docs/local-distribution.md) and
[native runtime guide](docs/native-runtime-releases.md) list the required source,
checksums, platform qualification, scientific checks and license evidence.
Pushes and CI checks do not publish packages.

</details>

- [Ask a usage question](https://github.com/phynite-lab/phynite-lab/discussions/categories/q-a)
  or [discuss an idea](https://github.com/phynite-lab/phynite-lab/discussions/categories/ideas).
- [Report a bug or request a feature](https://github.com/phynite-lab/phynite-lab/issues/new/choose).
- Report security vulnerabilities through the [private reporting policy](.github/SECURITY.md).

Please follow our [Code of Conduct](.github/CODE_OF_CONDUCT.md).

## License

Phynite Lab is licensed under **GNU Affero General Public License v3 only**
(`AGPL-3.0-only`). Commercial use is permitted under the license. Modified
versions offered over a network must provide corresponding source as required
by AGPL. See [LICENSE](LICENSE).

The app's **Source code and license** link and each release identify the exact
source commit and downloadable source archive. Third-party components and
separately downloaded solver runtimes retain their own licenses, notices and
corresponding-source obligations.
