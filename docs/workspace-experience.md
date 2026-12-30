# Workspace controls

These directions cover the 0.1.37 interface. Check `phynite-lab --version`
if your installed menus differ.

| Profile | Launcher | From a [prepared checkout](../README.md#develop-and-contribute) |
| --- | --- | --- |
| Local | `phynite-lab` | `npm run dev:local` |
| Research | `phynite-lab --research` | `npm run dev:local -- --research` |

Local work needs no login. **Settings → Account → Open Research workspace**
opens a separate profile with its own projects, solver installations and
credentials. In development, start that profile in a second terminal first.
For Research, choose **Continue with Google** and approve the displayed code.
Signing in leaves sharing off. Review the projects, destination and metadata
under **Settings → Account → Live monitoring** before enabling monitoring.
For details, see [Research monitoring](../README.md#optional-research-monitoring).

## Find your work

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

## Choose modules

Open **Modules → Browse**. All entries in this catalog are published by
Phynite Lab. Open a module to inspect its Canvas nodes, accepted inputs,
outputs and dependencies. **Installed** lists available installations.
**Runtimes** shows the host platform, installation progress and solver status.

| Module | What it provides |
| --- | --- |
| Phynite Lab | Built-in structure, trajectory import and figure nodes |
| Quantum ESPRESSO | DFT, relaxation, bands, DOS and phonons. Open **DFT pseudopotentials** to manage SSSP libraries. |
| BoltzTraP2 | Transport from QE bands. Requires QE and the Python package in the DFT runtime. There is no standalone installer. |
| LAMMPS | MD simulation. Check **Manual LAMMPS isolation** before running manual inputs. |
| OVITO | MD analysis and frame extraction. Shares the LAMMPS runtime download. |

Where offered, choose **Install**, check the platform, download size and
disk budget, then choose **Install runtime**. Wait for **Ready**. **Disable
module** hides its entries in **Add node** without uninstalling the runtime.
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

## Optional external agents

Use **Replay product tour** beside **Help & guides**, or open **Settings →
Privacy & session → External coding agents**. You choose which agents receive
the [text guide](local-ai.md). There is no embedded chat. Installing a guide
grants no project access and does not configure MCP or start sharing.
