# Workspace controls in the V6 source preview

Run `npm run dev:local` after [preparing the backend](../README.md#develop-and-contribute).
The default workspace opens locally without login. For a separate Research
profile, run `npm run dev:local -- --research` in a second terminal. While both
are running, **Open Research workspace** connects to that default development
profile. Choose **Continue with Google**
on the welcome screen and approve the displayed code. Signing in leaves project
sharing off. Review the destination and projects in **Settings → Account**
before enabling monitoring.

## Find your work

- **Projects** opens a project on Canvas. Sort by a column heading, including
  **Updated**. On a phone, **Filter and sort** also contains project creation,
  search and Trash. Each row shows the method and latest run when available.
- **Runs** shows active and recent jobs plus available latest project records.
  Select a run for its recorded timing and execution details.
- **Compute** shows local solver readiness, saved HPC profiles and job status.
  A saved profile alone does not establish a connection to a cluster.
- **Materials** lets you inspect a saved structure, import a file or search
  Materials Project with your own key.
- **Modules** shows the available scientific tools and runtime status.
  New node choices depend on enabled modules and solver readiness. Existing
  workflows retain their saved nodes when a runtime is missing.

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
the [text guide](settings-preferences.md#external-coding-agents). The older
AI backend remains for compatibility. The preview has no embedded chat, and
installing a guide neither connects MCP nor grants access to project files.
