# Workspace controls

These directions cover the 0.1.37 interface. Check `phynite-lab --version`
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

- **Projects** opens a project on Canvas. Sort by a column heading, including
  **Updated**. On a phone, **Filter and sort** also contains project creation,
  search and Trash. Each row shows the method and latest run when available.
- **Runs** shows active and recent jobs plus available latest project records.
  Select a run for its recorded timing and execution details.
- **Compute** shows local solver readiness, saved HPC profiles and job status.
  Use **Settings → Compute** for local CPU, RAM and parallel jobs, or to
  configure and test Slurm and OpenPBS profiles. A saved profile alone does not
  establish a connection. Where available, **Compute → Phynite Cloud** opens a
  separate review of inputs for a saved DFT calculation.
- **Materials → Saved** lists project structures. Select one to inspect it in
  3D, review cell parameters and check the source file and SHA-256. Choose
  **Add to Canvas** to link it to its project or **Open on Canvas** if linked.
  Use **Import** for a local file or **Materials Project** for the workspace's
  [online database](crystal-database.md). Both paths require a destination project.

## Choose tools

Open **Tools → Browse**. The **Settings → Tools** shortcut opens the same
catalog. Phynite Lab publishes all entries. Open a tool to inspect its Canvas
nodes, inputs, outputs and dependencies. **Installed** lists available tools.
**Runtimes** shows the host platform, installation progress and solver status.

| Tool | What it provides |
| --- | --- |
| Phynite Lab | Built-in structure, trajectory import and figure nodes |
| Quantum ESPRESSO | DFT, relaxation, bands, DOS and phonons. Open **DFT pseudopotentials** to manage SSSP libraries. |
| BoltzTraP2 | Transport from QE bands. Requires QE and the Python package in the DFT runtime. There is no standalone installer. |
| LAMMPS | MD simulation. Check **Manual LAMMPS isolation** before running manual inputs. |
| OVITO | MD analysis and frame extraction. Shares the LAMMPS runtime download. |

Where offered, choose **Install**, check the platform, download size and
disk budget, then choose **Install runtime**. Wait for **Ready**. **Disable
tool** hides its entries in **Add node** without uninstalling the runtime.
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

## Live canvas

Select a team in the workspace switcher and create a project, or use the
**Project workspace** menu on an existing personal canvas to move it to a
team. Only the assigned team sees the layout. Personal projects stay private.
Connecting an account alone does not share anything.

While the owner's project is open, other members see a canvas listed under
the owner's display name in that team's **Projects**. Open the row to see
each other's cursors and drag numbered nodes. Each person can pan and zoom
independently. Moves go directly into the owner's local workflow and use
its normal autosave. Only the owner can change connections, open editors
or launch calculations. Changes to the graph refresh the team's view.

The Research relay checks team access. It carries presence, cursor coordinates,
node positions and numbered connections. Project names, node labels and types,
parameters, files, results and local identifiers stay on the owner's computer.
This does not enable monitoring or project sync. Closing the owner's project or
returning it to **Personal** removes the canvas from the team. Layouts are
held in memory while connected, with up to 16 people, 256 nodes and 1,024
connections. A network interruption can delay or discard unacknowledged moves.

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
