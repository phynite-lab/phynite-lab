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
in the same project, then pass the results to an analysis node.

| Work with | What you can do |
| --- | --- |
| Crystal structures | Import local files or search Materials Project. Inspect and edit structures in 3D and prepare primitive cells, conventional cells and supercells. |
| Quantum ESPRESSO | Configure DFT workflows for SCF, relaxation, bands, density of states, phonons and transport. |
| LAMMPS | Prepare guided or manual molecular dynamics runs, inspect trajectories and connect analysis nodes. |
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

On first launch, the app opens **Research** in your browser. If the browser
stays closed, open the local URL printed in the terminal.

1. Choose **Connect to Phynite Lab**. Keep the local tab open to see your code.
2. If a verification tab doesn’t open, choose **Open verification page**.
3. On **phynitelab.com**, enter the code and approve this computer with your
   Phynite Lab account. The website handles any Google sign-in.

Later launches restore a valid saved session. If it expires, choose
**Reconnect to Phynite Lab** and approve the computer with the same account.
Signing out locks Research and keeps your files in `~/.phynite-lab-research`.
Connecting doesn’t enable project sync or monitoring.

**Upgrading from an earlier version?** Use `phynite-lab --local` to open
your original workspace in `~/.phynite-lab` or to work offline without a
login. Research starts separately. The launcher leaves existing projects,
solver installations and credentials in their original profile.

npm installation requires no Phynite sign-in. Keep npm optional dependencies
enabled so npm selects the native app and backend for your platform. A complete
package runs without Docker, a global Python installation or a source checkout.

### Before your first calculation

1. In **Tools**, select **Install** on **Quantum ESPRESSO** for DFT,
   **LAMMPS** for molecular dynamics or **OVITO** for analysis. The progress
   ring shows the download. Press its square to stop before verification. Phynite Lab selects a build
   for your computer. LAMMPS and OVITO share their download.
2. Quantum ESPRESSO includes SSSP PBE Precision and Efficiency. Choose the
   library for your calculation or provide exact UPF files. For manual MD,
   check **Tools → LAMMPS → Manual LAMMPS isolation** and verify your chosen
   force field, element mapping and license.
3. Review CPU, RAM and parallel jobs under **Settings → Compute**. Create a
   small reference calculation, select **Your computer** in the run review
   and inspect the final state, numerical output, execution log, provenance
   and checksums before moving to a larger workflow.

For the full setup and troubleshooting path, see
[install, update and diagnose](https://phynitelab.com/guide/npm-local-app).

<details>
<summary>Pseudopotentials and failed runs</summary>

Quantum ESPRESSO installs both SSSP libraries with the solver.
Downloads use the pinned official Materials Cloud release,
retain its license notices and are checked before activation. Installing a
library preserves your selected physical settings. You can also upload UPF files
without installing a library.

If a run fails, open the node's **Execution result** for the reason,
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
# Run Research without opening the browser
phynite-lab --no-open --port 3024

# Inspect, stop or diagnose the default Research workspace
phynite-lab status
phynite-lab stop
phynite-lab doctor

# Use the previous local workspace without signing in
phynite-lab --local
phynite-lab status --local
phynite-lab stop --local
phynite-lab doctor --local

# Stop running instances before updating, then launch again
npm install -g phynite-lab@latest
```

`--research` is an alias for the default profile. For a custom workspace,
pass the same profile flag and `--data-dir` to `status`, `stop` and `doctor`.
Use `phynite-lab --data-dir /path/to/new-research` with an empty directory
for a new Research profile. The launcher refuses to open a Research directory
with `--local`. Updates preserve saved data.

The launcher checks npm for updates in the background and displays a notice
when a newer version is available. It never installs updates automatically.
Successful checks are cached for up to six hours and failed/offline checks for
five minutes. You can keep working when the registry is unavailable.

</details>

## Workspaces and local storage

Both profiles keep projects, inputs and results on your computer. SQLite
stores metadata and files hold the artifacts. The hosted control plane is
maintained separately. You can build the app and run `phynite-lab --local`
without a hosted account.

In Research, choose a team workspace before creating a project. All current
members can open it by name and move numbered nodes together. The team
service stores the title, update time, node positions and connections so the
canvas remains available when the creator is offline. Cursors and presence
are temporary. Node labels, parameters, inputs, files and raw results stay on the
originating computer. Team projects require the Research canvas service.

### Workspace in 0.1.40

Open **Settings → Account** to manage your profile and connection. Choose
**Edit** beside **Research details** to change the name shown on this computer.
Your Google name is the initial value. See the [release notes](docs/releases/0.1.40.md).

Open a project on Canvas, inspect saved structures in **Materials**, check
runtime readiness in **Tools** and follow jobs in **Runs** and **Compute**.
Choose **All workspaces** to browse projects across teams. Create categories
and set custom colors in **Projects**. Preferences stay in this browser.
**Settings → Compute → Remote hosts** can import [SSH aliases](docs/hpc-clusters.md).
Only an explicit connection test contacts the remote host.

The app includes **Studies → Scientific Compare** for QE and MD,
local verification of transferred study archives, [read-only CLI, Python and MCP
access to live run history and exported comparisons](docs/local-evidence.md)
and [configurable Canvas tools for measurements and conversions](docs/tools-sdk.md).
Import a manifest from **Tools → Installed → ⋯**. The optional
[BoltzTraP2 companion](docs/transport-runtime.md) passed native checks on
Apple Silicon, Intel Macs, Linux x64 and Linux ARM64. Installation requires
a build with the matching verified wheel. Intel verification covers
the companion in a source checkout. The npm platform list remains unchanged.

The workspace **Labbook** is a local board. The **Labbook** tab inside a
project opens its [versioned Notes editor](docs/project-notes.md) with Markdown, LaTeX, autosave and a record of comments and revisions. The [workspace guide](docs/workspace-experience.md)
covers these controls and how to try them from this checkout. Check your
installed version with `phynite-lab --version` if the menus differ.

In 0.1.40, [study plans and publication evidence](docs/study-plans.md)
link selected quotations to Canvas cases, local approvals, resource limits,
verified measurements and exportable reports. [Study permissions](docs/local-evidence.md#study-permission)
let an external agent propose experiments. Approve them on the desktop. For remote
LAMMPS, [qualify your cluster profile](docs/hpc-clusters.md#qualifying-a-cluster-for-molecular-dynamics) first.

The tour lets you select external agents and choose **Install selected** or
continue without them. Open **Settings → AI agents** to read the bundled
guide, check each installation path and install, disable or re-enable the guide
for each tool. Each selected tool gets a text-only `SKILL.md`. This grants no
project access, configures no MCP server and starts no sharing. The earlier AI
backend remains for compatibility. There is no embedded chat in this workspace.

In **Settings → Skills**, search or filter the local materials science
library or write your own instructions. One switch per skill controls Codex,
Claude Code and Antigravity together. Personal skills stay in the local
library until you enable them. Disable a skill before editing or deleting it.
Phynite Lab leaves modified files alone. See [managing skills](docs/local-ai.md#skills)
for an example.

### Team results

New runs in team projects appear in **Research Memory** for everyone in the
same workspace. Verified QE energy per atom and the final MD sample appear
automatically with the run. Scientific Compare adds the chosen tolerance
and measurement, including the MD window mean. Local and Personal projects
and earlier runs stay outside this history.
See [what the team retains](docs/workspace-experience.md#research-memory).

### Optional Research monitoring

1. Launch `phynite-lab` and [connect this computer](#get-started) if prompted.
   Finish account setup at [Research](https://research.phynitelab.com/)
   if needed. From the offline workspace, **Settings → Account →
   Open Research workspace** opens Research separately.
2. Open **Settings → Account → Live monitoring**. Connecting sends no project
   data.
3. Select a workspace and local projects. **Share compute targets** defaults
   to off for new selections. Choose **Review monitoring**,
   verify the workspace, projects and permissions, then **Enable monitoring**.
   Members can see selected project names, current and future run types,
   timing, progress, status and the computer alias and connection.
   Inputs, raw results, paths and logs stay local.
4. Keep the application running for updates. **Stop sharing** removes the shared
   view after the server acknowledges the change. Offline removal waits for
   reconnection. This also stops new summaries for the selected team
   projects. Published summaries stay in Research Memory. Signing out
   pauses reporting and keeps the previous snapshot.
   Review selections again after reconnecting to resume.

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

To record new prompts, enable **Share new prompts**, confirm the selection
and [connect a prompt source](docs/local-evidence.md#record-new-prompts).
Only an authorized hook, CLI submission or MCP call can add a new message.
Phynite Lab does not search external conversations. Current and future team
members can read shared prompts under **Projects → Sessions**. To remove them
while keeping run monitoring, clear the option and confirm the updated review.
Removal takes effect once Research acknowledges the change.

<details>
<summary>Storage, backups and large Quantum ESPRESSO runs</summary>

Research uses `~/.phynite-lab-research` and `--local` uses `~/.phynite-lab`.
Use `--data-dir` to choose a separate directory for the selected profile.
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

Development uses `~/.phynite-lab-research-dev` on port 3025 for Research.
Run `npm run dev:local -- --local` to open the offline development workspace
in `~/.phynite-lab-dev` on port 3001. The npm launcher uses ports 3024 and
3000 respectively, with separate data directories. Install solvers in the
profile where you plan to run them. To select another directory, stop its
current instance and pass `--data-dir` with the matching profile flag.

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
