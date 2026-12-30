# Workspace controls

These directions cover the source preview after 0.1.38. Check `phynite-lab --version`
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
account. Signing out locks Research and preserves your projects. Connecting
leaves sharing off.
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

- The workspace picker lists **All workspaces**, **Personal** and your teams.
  Search by name and press Enter to select a match. From All workspaces,
  choose a destination explicitly when creating a project.
- **Projects** opens a project on Canvas. Sort by a column heading, including
  **Updated**. On a phone, **Filter and sort** also contains project creation,
  search and Trash. Each row shows the method and latest run when available.
  Use **New category** to organize projects. You can rename or delete a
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

Open **Tools → Browse**. Phynite Lab publishes all entries. Open a tool to inspect its Canvas
nodes, inputs, outputs and dependencies. **Installed** lists available tools.
Each tool shows installation progress and solver status.

| Tool | What it provides |
| --- | --- |
| Phynite Lab | Built-in structure, trajectory import and figure nodes |
| Quantum ESPRESSO | DFT, relaxation, bands, DOS and phonons. Includes both SSSP PBE libraries. |
| BoltzTraP2 | Transport from QE bands. Requires QE and a detected BoltzTraP2 installation. This preview has no standalone installer for it. |
| LAMMPS | MD simulation. Check **Manual LAMMPS isolation** before running manual inputs. |
| OVITO | MD analysis and frame extraction. Shares the LAMMPS runtime download. |

Choose **Install** to download the compatible build and its dependencies.
The percentage measures download bytes. Unpacking and verification have
separate status messages. **Finish setup** adds missing SSSP libraries to
an existing QE installation. Wait for **Ready**. **Disable tool** hides its entries in **Add node** without uninstalling the runtime.
Missing or unready runtimes also hide affected entries. Saved workflows keep
their nodes. Run review checks the actual destination and required capabilities.

## Edit a workflow

Canvas and the scientific editors share a single tabbed work area. Closing a
tab keeps the underlying resource. With Canvas focused, press **N** to add a
node, drag between compatible ports, then double-click a node to review its
inputs. Press **Shift+R** to review a run or **?** for Canvas shortcuts. Text
fields and scientific editors keep their own controls.

Use **Research context** for the project timeline and run evidence. The project
**Labbook** tab opens the existing project Notes editor for longer documents,
drafts and revisions. The workspace sidebar's **Labbook** opens a separate
local board. Use **+** in **Open**, **In progress** or **Resolved** to record
a question, issue, decision or observation. Linking an entry to a project keeps
it on this board. Research monitoring does not publish the board.

## Studies and Scientific Compare

Open **Studies** in a project with QE or MD. For a QE parameter study,
connect a crystal to SCF and record your question, axis and values. Review
the generated cases before running them. MD comparisons use existing runs.

In **Scientific Compare**, select 2–32 jobs, a baseline and a positive
tolerance in the displayed units. The comparison checks executed artifacts
and model identities. For SCF, it converts verified total energy to eV per
executed atom. Only a common study's declared cutoff or k-grid change can be
excluded from the input check. For MD, choose a time window in ps after
equilibration. The app averages the recorded samples in that window. Check the
sampling interval and stationarity yourself. At least three compatible runs
with distinct generated seeds are required for a replica estimate.

Inspect diagnostic messages before interpreting any differences. Export CSV
for analysis or [authorize a JSON snapshot](local-evidence.md) for an
external client. In **Replay preflight**, open a transferred study ZIP to
check its contents and model requirements locally. To compare an independent
QE total-energy rerun, choose its ZIP and enter your tolerance. The check
does not submit jobs, establish authorship or establish physical validity.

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

The preview requires a compatible Research service. For a team project,
confirm **Settings → Account → Live monitoring** for the same team and project.
New workflow completions, failures and cancellations can then appear under
**Research context → Research Memory** and on the shared canvas. Each summary
includes a calculation type, end time, final state and, for failures, a
diagnostic category. Existing run history is never imported.

**Compare** works locally. To send verified numerical measurements, expand
**Share measurements** and select the named team. Review values, units and
tolerance before sharing. Only new jobs completed during uninterrupted
monitoring qualify. Local queueing does not confirm server delivery.
Stopping monitoring invalidates pending records. Already delivered records
remain available to current and future team members. Each project accepts
up to 128 summaries, including measurements. At capacity the service rejects
new records. Keep your own evidence independently.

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
