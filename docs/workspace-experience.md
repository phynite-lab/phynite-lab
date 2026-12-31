# Workspace controls

These directions cover version 0.1.40. Check `phynite-lab --version`
if your installed menus differ.

| Profile | Command | Default port | Data directory |
| --- | --- | --- | --- |
| Research | `phynite-lab` | 3024 | `~/.phynite-lab-research` |
| Local | `phynite-lab --local` | 3000 | `~/.phynite-lab` |
| Research in a [prepared checkout](../README.md#develop-and-contribute) | `npm run dev:local` | 3025 | `~/.phynite-lab-research-dev` |
| Local in a prepared checkout | `npm run dev:local -- --local` | 3001 | `~/.phynite-lab-dev` |

Open the local URL printed in the terminal. On first launch, choose
**Connect to Phynite Lab** and keep the local tab open. If a verification
tab doesn’t open, choose **Open verification page**. On **phynitelab.com**,
enter the code shown in the local tab and approve this computer with your
Phynite Lab account. The website handles any Google sign-in.

Research restores a valid saved session on later launches. If it expires,
choose **Reconnect to Phynite Lab** and approve the computer with the same
account. Signing out locks Research and preserves your projects. Signing
in alone never uploads a project. In a team workspace, members automatically
see the project name, Canvas layout and [new run summaries](#research-memory).
This leaves live progress, prompt recording and file sync off.
Review the projects, destination and metadata under **Settings → Account →
Live monitoring** before enabling [monitoring](../README.md#optional-research-monitoring).

Use `--local` for an earlier local workspace or offline work without a login.
Each profile has its own projects, solver installations and credentials.
**Settings → Account → Open Research workspace** opens the separate Research
profile. During development, first start `npm run dev:local` in a second terminal.
The `--research` flag remains an alias for the default.

## Find your work

Click the sidebar edge to collapse it or drag to resize. Move the pointer
to the far left of the window to reveal it temporarily. Press `[` outside
text fields to toggle the sidebar. Settings uses the same controls.

On the first visit, choose any external agent guides or continue without
agents. The tour highlights controls in this workspace. Use the arrow keys
or **Next** to move through it. Press **Escape**, then **Later**, to pause.
Choose **Replay product tour** in the sidebar to resume. Inside a project
that action opens a separate Canvas walkthrough.

- The workspace picker lists **All workspaces**, **Personal** and your teams.
  Search by name and press Enter to select a match. From All workspaces,
  choose a destination explicitly when creating a project.
- **Projects** opens a project on Canvas. Sort by a column heading, including
  **Updated**. Start with **New project**. On a phone, tap **+** beside
  **Filter and sort**. Open that menu to search, sort, change the category
  filter or open Trash when available. Each row shows the method and latest
  run when available. Use **Project options → New category** on desktop to
  organize existing projects. You can rename or delete a
  category without deleting any projects. Click the color beside a project
  to choose a suggestion, use the color picker or enter a six-digit HEX
  color. Categories and colors are personal browser preferences. Clearing
  browser storage removes those preferences.
- **Runs** shows active and recent jobs plus available latest project records.
  Select a run for its recorded timing and execution details.
- **Compute** shows local solver readiness, saved HPC profiles and job status.
  Use **Settings → Compute** for local CPU, RAM and parallel jobs, or to
  configure and test Slurm and OpenPBS profiles. A saved profile alone does not
  establish a connection. **Remote hosts** can import supported aliases from
  [your SSH configuration](hpc-clusters.md). Where available, **Compute → Phynite Cloud** opens a
  separate review of inputs for a saved DFT calculation.
- **Materials → Saved** lists project structures. Select one to inspect it in
  3D, review cell parameters and check the source file and SHA-256. Choose
  **Add to Canvas** to link it to its project or **Open on Canvas** if linked.
  Use **Import** for a local file or **Materials Project** for the workspace's
  [online database](crystal-database.md). Both paths require a destination project.

## Choose tools

Open **Tools → Browse**. Phynite Lab publishes the built-in catalog. Open a tool to inspect its Canvas
nodes, inputs, outputs and dependencies. **Installed** lists available tools.
Each tool shows installation progress and solver status.

| Tool | What it provides |
| --- | --- |
| Phynite Lab | Built-in structure, trajectory import and figure nodes |
| Quantum ESPRESSO | DFT, relaxation, bands, DOS and phonons. Includes both SSSP PBE libraries. |
| BoltzTraP2 | Optional electronic transport. Install adds only the missing compatible QE, SSSP and transport dependencies. Open the tool to see any compatibility issue. |
| LAMMPS | MD simulation. Check **Manual LAMMPS isolation** before running manual inputs. |
| OVITO | MD analysis and frame extraction. Shares the LAMMPS runtime download. |

Choose **Install** to download the compatible build and its dependencies.
The ring tracks the byte count across packages and any missing libraries.
Press its square to stop a download. In-flight transfers stop at the next
read or timeout. Verified packages can be reused on retry. Unpacking,
verification and activation cannot be interrupted with this control. **Finish setup** adds missing SSSP libraries to
an existing QE installation. Wait for **Ready**. **Disable tool** hides its entries in **Add node** without uninstalling the runtime.
Missing or unready runtimes also hide affected entries. Saved workflows keep
their nodes. Run review checks the actual destination and required capabilities.

BoltzTraP2 requires the matching Phynite DFT build or an already working
transport setup. The installer preserves system QE and incompatible older
builds. A working QE calculation alone does not enable the transport node.
Only a [verified companion package](transport-runtime.md) can enable Install.
See the [platform checks](transport-runtime.md) for build availability and
limits on reproducibility. Disabling either QE or BoltzTraP2 hides the transport
node in Add node and preserves existing graphs.

Use **Tools → Installed → ⋯ → Import JSON** for a [v2 tool file](tools-sdk.md).
**Manage imported tools** opens the offline runner. **Add node** lists the
newest compatible, enabled version of each tool. Saved nodes keep the
original version and checksum. Connect
a periodic structure or enter a scalar, save the configuration, then review
the run. Tool operations run locally and have no solver permissions.

## Usage and storage

Open **Usage** to inspect local job timing, CPU-hours and active runs.
Expand a row for its receipt. Open **Storage** to inspect measured file
sizes, the category breakdown and archive controls. Empty categories are
omitted. Unmeasured values remain unknown. Local disk measurements are
separate from the cloud quota. The same summaries appear in **Workspace
resources**. Access Settings through your account menu or the offline
sidebar. With the sidebar closed, click the top-left pane icon to pin it,
move to the left screen edge to peek or press `[` to toggle.

## Edit a workflow

Canvas and the scientific editors share a single tabbed work area. Closing a
tab keeps the underlying resource. With Canvas focused, press **N** to add a
node, drag between compatible ports, then double-click a node to review its
inputs. Drop a connector on empty space to choose a compatible node or install
the required tool. Press **Shift+R** to review a run or **?** for Canvas shortcuts. Text
fields and scientific editors keep their own controls.

In **Research context → Runs**, expand a run to check its evidence. Enter a
decision and choose **Record decision** to link it to that run in **Timeline**.
The CSV and JSON exports contain the filtered run metadata. Keep the original
artifacts separately. For imported tools, use **Canvas tools → Export tool set**
to [transfer the exact definitions](tools-sdk.md#reproduce-a-canvas-tool-set-on-another-computer).

The project **Labbook** tab opens [Notes](project-notes.md) for longer documents,
drafts and revisions. Use Markdown and LaTeX, review changes in Activity
and wait for **Saved** before leaving. The workspace sidebar's **Labbook** opens a separate
local board. Use **+** in **Open**, **In progress** or **Resolved** to record
a question, issue, decision, observation or note. Linking an entry to a project keeps
it on this board. Research monitoring does not publish the board.
Use [Literature](local-evidence.md#public-literature) on the board to look up
a public paper, screen related studies and save an editable reading list.

## Studies and Scientific Compare

See [study plans and publication evidence](study-plans.md) to approve a queue,
replicate a paper or review the evidence for a result.

Open **Studies** in a project with QE or MD. In **QE study**, connect a
crystal to SCF and record your question, axis and values. In **MD study**,
connect a crystal or saved extracted frame to a guided MD simulation. Choose
a potential that maps every element. Connected OVITO analyses repeat for each
trajectory. Manual LAMMPS input and directive blocks cannot be varied here.

- **Replica velocity seed** changes exactly one enabled Velocity initialization
  stage before dynamics. Enter distinct integers from 1 to 2147483646. A shared
  Langevin stream would correlate the replicas, so this study excludes it.
- **NVT / NPT target temperature** changes both endpoints of one constant
  thermostat target in K. Existing velocity seeds, pressure and damping stay
  fixed. A ramp or multiple enabled NVT/NPT stages make the target ambiguous.

Review the 2–32 cases, units and settings in the preview. **Create study**
adds editable Canvas nodes and a shared reference snapshot. The study records
the source and template SHA-256 hashes and the MD stage, original setting and
requested value. **Review study run** opens the normal preflight before you
confirm execution. Use **Compare cases** to show jobs from the saved study.

In **Scientific Compare**, select 2–32 jobs, a baseline and a positive
tolerance in the displayed units. For SCF, the app converts verified energy
to eV per executed atom. In one saved study the app allows the declared
change after verifying it against each executed input. This covers the
wavefunction or density cutoff, k-grid, total charge, smearing width and
cell deformations. Other settings must still agree. Differences across
charge states or geometries need a physical interpretation specific to the
study. A pair of points within tolerance cannot establish convergence.

For MD, select an equilibrated window in ps. Each run contributes the
arithmetic mean of its recorded samples, including both endpoints.
Identical repeated rows count once.
Conflicting states at one time in the window prevent a measurement. Choose
a start time after minimization. Deltas require matching sample times, model,
source, solver version and compatible executed inputs. Temperature studies
allow only the declared thermostat change. For a replica mean and standard
error, select at least three completed runs with distinct generated seeds
and otherwise matching settings. Reused results add no independent evidence.
Check equilibration, stationarity and independence separately.

**Compare cases** keeps the order in which you created the study. **Select
completed** picks the first eligible case as the baseline unless you already
selected one. Change the baseline to inspect signed differences from another
run. Inspect diagnostic messages before interpreting any differences. Export CSV
for analysis or [authorize a JSON snapshot](local-evidence.md) for an
external client. A separate live grant allows reading run history and
diagnostic categories without sharing measurements.

In **Replay preflight**, open the original study ZIP and a separate rerun
ZIP. If either archive omits a licensed model, select all its missing files
from disk for local SHA-256 checks. The browser never installs the files.
QE total energy requires identical SCF inputs, models and pw.x build.
For MD choose temperature, pressure or potential energy and a common time
interval in ps. The arithmetic means require matching sample times, exact
LAMMPS input and structure bytes, source and model identities, and recorded
LAMMPS and OVITO versions. Unlike replica comparison, a different seed
prevents verification. Version strings alone cannot identify an MD build.

Enter a positive tolerance in the displayed unit. **Compare rerun** reports
the signed difference and whether its magnitude is within tolerance.
**Save report** exports the study manifest hashes, run IDs, comparison
settings and measurements. Keep the original archives. A report verifies
internal agreement only. It cannot establish authorship or physical validity
and the check never submits a job.

## Live canvas

Choose a workspace in the sidebar before creating a project. Access follows
the workspace. Everyone in the team sees the project by name under **Projects**,
including when the creator's computer is offline. There is no project-level
sharing switch. Signing in does not move existing projects to a team.

Open the same project to see each other's pointers and drag nodes. Each person
can pan and zoom independently. The team sees numbered nodes and connections.
Only the originating editor can change connections, open scientific editors
or run calculations. When it reconnects to the same graph, it imports positions
changed by the team and saves them through the normal local workflow.

Research checks active membership. The team workspace stores project titles,
update times, numbered connections and node positions. The service uses opaque
identifiers to match projects and graph revisions. Presence and cursor positions
are transient. Canvas keeps node labels, parameters, files and raw results local.
This does not turn on monitoring or project sync.

Team creation, renaming and deletion require an online connection. Reconnecting
can discard movements the team service did not receive. A workspace supports
up to 96 shared projects. Each canvas supports up to 16 simultaneous participants,
256 nodes and 1,024 connections.

## Research Memory

When you create a project in a team workspace, new Canvas and standalone
jobs appear automatically in **Research context → Research Memory**. On
Research, open **Projects**, **Runs** or **Labbook → Research Memory**.
A job has one record even if both the worker and Canvas report completion.
Every member of that team
can read them as soon as they arrive, even if nobody opens Compare or turns
on Live monitoring. The team receives a final state, time and workflow kind, with a
diagnostic category for failures. Local and Personal projects stay outside
this history. Signing in does not backfill old jobs or upload projects.

For a verified SCF or relaxation result the app sends the final energy per
atom in eV. It checks the retained input, atom count, solver output, convergence
and artifact hashes. A solver warning stays visible with the energy. Review
the source log before interpreting it. A verified MD result contributes the last sample in ps,
K, bar and eV. Check equilibration independently. Missing or inconsistent
evidence leaves a status only. Raw files, node names, settings, inputs, logs,
paths and account balances stay private.

Choosing **Compare** also records verified comparable values, units and your
tolerance for eligible new completions. An MD comparison uses a window mean.
Changing selections or typing does not publish. Repeating a comparison
with the same measurement and tolerance does not duplicate it. Each new
comparison appears under its run, linked by a random record ID. Older
measurements without a link stay separate. Review the window, assumptions
and full evidence on the source device.

The service rechecks membership and project ownership at delivery. Opening
a project does not enable machine monitoring or prompt capture. Those
permissions are separate. If you explicitly enable monitoring and then stop
it for that project, new summaries stop too and its pending records become
ineligible. Removing access or ending the session invalidates pending sends.
Existing summaries remain with the team. A completion must be provably
newer than the current authorization, so ambiguous timestamps are excluded.

**Research Memory** shows queued, delivered and rejected counts on the
source device. A delivery is confirmed only after the server acknowledges
that record. Browse team history in pages of 64. Older readers see up to 128
compatible records. Search the current page by claim, citation, measurement,
unit or study status. Private files and full PDF excerpts stay on this computer.
Keep independent archives of important results.

## Optional external agents

Use **Replay product tour** beside **Help & guides**, or open **Settings →
AI agents**. Choose which agents receive the [text guide](local-ai.md).
In Settings, review the instructions and manage each installation separately.
Open **Settings → Skills** to search and filter materials science skills,
write your own instructions and turn each skill on or off for all three
agents at once. Personal skills stay in the local library until enabled.
Phynite Lab leaves edited files untouched. There is no embedded chat.
Installing a guide grants no project access and does not configure MCP or
start sharing.

## Verify the workspace preview

With a local development server running and Playwright Chromium installed,
run `node scripts/smoke-workspace-tools.mjs 3001` using your UI port. The
test intercepts browser API calls with fixtures. It checks both themes,
empty workspaces, tooltips, download cancellation, reloads and retries
without installing software.
