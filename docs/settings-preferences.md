# Settings and preferences

Use the settings sidebar or
search to find device preferences, scientific resources, privacy controls
and sharing controls. On smaller screens, open the Settings
navigation drawer. **Back to workspace** returns to the app.

## Find the right page

| Page | Purpose | Stored with |
| --- | --- | --- |
| Appearance & language | System/light/dark mode, theme presets, accent, custom colors, per-mode fonts/colors, contrast, density, motion, language | This browser |
| Keyboard shortcuts | Customize supported application shortcuts; restore defaults | This browser |
| Notifications | Job/runtime alerts and optional desktop notifications in local mode; hosted notification choices on the website | Browser in local mode; account for hosted delivery settings |
| Compute | Local CPU, RAM, parallel jobs and HPC cluster profiles. The website has separate worker controls. | Local workspace or signed-in hosted account |
| Account | Profile, connection, monitoring, billing and sign-out | Personal photo in Research, display name and research details on this computer |
| Usage | Recorded job time and resources | Execution records |
| Storage | Measured local artifacts and project archives in local mode; measured cloud inventory on the website | Local workspace or cloud account, clearly labeled |
| Tools | Open the scientific tools catalog in the workspace | Local workspace |
| AI agents | Install, disable or re-enable the Phynite Lab guide for each agent | Selected skill folders on this computer |
| Skills | Browse or create skills and switch each one on or off for all agents at once | Local library and all three agent folders |
| Privacy & session | Privacy and current session | Session controls depend on the current mode. |

Open **Settings → Account** and choose **Edit** beside **Research details**.
**Display name** starts with your Google name. Type the name you want to use
in the app. You can also update your institution, role and research area.
Choose **Save changes**. These edits stay on this computer and leave your
Google and Research accounts unchanged.

The account menu and Personal workspace use your Research photo, then your
Google photo or initials. On desktop, **Change photo** opens Research.

The offline workspace (`phynite-lab --local`) keeps its own stable local
identity. **Account → Open Research workspace** opens Research separately.

In Research, open **Account → Billing** to check your Personal Quanta balance
and storage [on the web](https://research.phynitelab.com/#personal/billing).
Installing the local application does not create a paid subscription or start
a billable job.

## Appearance and language

Choose System, Light, or Dark using the mode previews. System follows the operating-system color scheme. The Theme menu offers Phynite, Paper, Slate, and Custom. Background and Foreground are always available; an unreadable draft remains unapplied until both colors reach 4.5:1 text contrast. This lets you change a light pair to a dark pair without getting stuck between choices.

Advanced includes numeric UI/code font sizes, System/On/Off interface motion, separate light/dark appearance, interface contrast, density, and language. Separate modes remembers independent themes, colors, contrast, and font sizes; turning it off shares the current mode's appearance. Contrast changes interface text/borders, never scientific figures, trajectories, or numerical values. Download theme saves a device-preference JSON document; Copy theme copies the same settings without account credentials or research data.
Accent, comfortable/compact density, interface font size, code font size, and
reduced motion apply immediately. Restore defaults resets device controls. These
choices affect interface presentation, not structure units, plot samples,
publication figure dimensions, or executed solver settings.

Language supports English and Bahasa Indonesia, with automatic browser detection.
Scientific keywords, chemical symbols, and user-provided publication text keep
their original meaning and syntax. Documentation keeps the current topic when
switching language.

Preferences are local to the browser profile and site origin. Another computer,
another browser, or a different localhost port may have different choices.
Signing in or out of Phynite Cloud does not turn appearance into an account
preference. Clearing site data resets these choices and leaves both
[profile directories](local-distribution.md#launch-profiles) intact. If
browser storage is unavailable, changes remain usable for the current visit
but may not survive reopening.

## Keyboard shortcuts

The Keyboard page lists the actions that can actually be rebound. Select a
binding and type the supported key combination, disable it when offered, or
restore defaults. The current bindings apply immediately and stay in this
browser. Primary/Mod means Command on macOS and Control on Linux/Windows.

You can rebind opening Settings and toggling the workspace sidebar.
Press **?** on a focused Canvas to see its shortcuts. Geometry editors,
figure tools and text fields keep their own key bindings.

## Notifications

The local Notifications page independently enables completed jobs, failed or
cancelled jobs, and completed/failed scientific-runtime installations. These
alerts observe actual state changes while Phynite Lab is open; existing final
jobs are not new completions. In-app updates do not require desktop permission.

Desktop notifications are optional and require browser permission. Enable the
option to request permission, then use Send test notification to check delivery.
If permission is denied, change this site's browser permission before enabling it
again. Background desktop delivery depends on browser and operating-system
support. Closing the app does not schedule a cloud push or email. Hosted email
and inbox choices remain separate from local desktop alerts.

## Compute on this computer

Open **Settings → Compute → This computer**. Review the detected logical cores
and physical RAM. Set **CPU**, **RAM (MiB)** and **Parallel jobs**, then choose
**Save budget**. The default is one job, about half the logical cores and at
most half the physical RAM. Each job may
request an explicit allocation within scheduler capacity. Allocated resources
are different from measured utilization; more cores do not guarantee a faster
solver. Where the platform uses memory monitoring, the RAM budget is a monitored
limit rather than an OS-enforced hard limit. Changing defaults does not resize
jobs already running.

Under **HPC clusters**, choose **Add Cluster**, configure a Slurm or OpenPBS
profile for QE, save it and choose **Test Probe**. Check the connection, scheduler and remote solver before
a submission. See [HPC clusters](hpc-clusters.md) for prerequisites and recovery.

For solver downloads, open **Tools → Browse** in the workspace.
Choose **Install** for Quantum ESPRESSO, LAMMPS or OVITO.
The tool shows progress and readiness for this computer.
Downloads use pinned manifests and checksums with staging before activation.
An interrupted or invalid update must preserve a working runtime. Potential
libraries retain their own licenses and input requirements.

Keep the CLI running and the computer awake. Follow the actual queued/running/
final state and first solver error in the job log. Cancel stops the owned job;
after a restart, interrupted jobs require review instead of automatically rerunning.
Open **Tools → LAMMPS → Manual LAMMPS isolation** for the native probe
result. Missing sandbox support blocks manual execution and shows the remedy.
Never lower scientific settings merely to hide a runtime or resource failure.

The hosted website uses a different personal-worker connection. Its download,
Connection code, and Docker pairing instructions are preserved in the
[personal-compute guide](https://phynitelab.com/guide/local-compute). Native npm jobs do not require that
pairing, Docker, a global Python installation, or a Phynite Cloud account.

## Materials Project API key

Open **Materials → Materials Project → Database access** in the workspace.
Enter your own key, choose **Save API key**, then **Test connection**.
The write-only field clears after saving. Choose a project and select
**Search Materials Project** to [inspect and import a structure](crystal-database.md).
This is the only online database in the workspace. Local file imports need no key.

The native service keeps the key in the OS credential store, separate from
project data. If the credential store is unavailable, **Database access**
explains that the key lasts only until the service restarts. The key stays
out of the status API, exports, Cloud Sync, browser storage and logs.

A saved key overrides `MP_API_KEY` from the launcher's environment. Removing the
saved key exposes that environment fallback if present. To clear the fallback,
unset the environment variable and restart. Hosted server configuration remains
separate; the local key is never uploaded to Phynite Cloud.

## External coding agents

In the welcome tour, select Codex, Claude Code or Antigravity, check the
destination paths and choose **Install selected**. You can continue without
agents. To add a guide later, open **Settings → AI agents**. Review the bundled
instructions and the destination for each agent, then choose **Install**.

Each installation writes a text-only `phynite-lab/SKILL.md` to the selected
skill folder. Other tools can read the shared Codex folder. **Installed**
confirms that the guide matches this version. **In use** means an existing
folder was left intact. **Unavailable** means the installer could not safely
use that location.

Open an agent’s details to copy its path. You can disable the matching guide
and enable it again later. Modified files stay untouched. Refresh to check
the folders again after a manual change.

Manage login and permissions in the external agent. Installing a guide does
not configure MCP, grant project access or enable monitoring. Review the
agent's existing permissions before sharing research. The older backend
remains for compatibility. There is no embedded chat. See [external agent
guides](local-ai.md) for installation paths and permissions.

## Skills

In **Settings → Skills**, search and filter the local library. Open a built-in
materials science skill to read its instructions. You can also create, edit
and delete personal skills. For example, write a checklist that asks an agent
to report the units, pseudopotential source and convergence evidence for a
proposed DFT study.

Saving keeps a personal skill in the local library. Each skill has one switch
for Codex, Claude Code and Antigravity together. Turn it on to install the
instructions in all three folders. Turn it off before editing or deleting a
personal skill. After an edit, turn it back on to install the new version.
Disabled copies remain on disk after deletion. Phynite Lab leaves modified
files alone.

Keep private research and credentials out of these text files. Managing a
skill neither uploads your project nor launches a calculation. Manage the
original Phynite Lab guide separately under **Settings → AI agents**.

## Account, sync, usage, and storage

`phynite-lab` opens Research. On first launch, choose **Connect to Phynite Lab**.
If the verification tab doesn’t open, choose **Open verification page**.
On **phynitelab.com**, enter the code shown in the app and approve this computer
with your Phynite Lab account. The [connection instructions](local-distribution.md#connect-to-phynite-lab)
cover browser sign-in and account setup.

Research restores a valid saved session on later launches. If it expires,
choose **Reconnect to Phynite Lab** and repeat the approval with the same
account. Signing out locks Research and pauses reporting. To work offline
without signing in, run `phynite-lab --local`. This opens the original local
workspace and leaves Research data separate.

Connecting does not enable monitoring, upload projects or start sync.
To share run metadata, open **Account → Live monitoring**, select projects
and a destination, then review and confirm. After signing out, review the
selection again to resume reporting. Cloud compute is unavailable in Research.

**Share new prompts** enables recording for the projects you review.
After confirmation, expand **Connect a prompt source** and copy the project ID.
Give one trusted external agent a [prompt grant](local-evidence.md#record-new-prompts)
and connect its submission hook or MCP tool. Signing in and installing a guide
alone do not record anything. Members can read new submissions in the project's
Sessions view. Disable sharing and confirm to clear shared prompts when Research
acknowledges the update. Previously read messages cannot be recalled.

In profiles that support Cloud Sync, enable it per project after reviewing the
upload scope and size. **Compute → Phynite Cloud** in the workspace requires
separate input-transfer approval for a saved DFT calculation.
Availability depends on the service catalog, account, quota and billing.

Usage shows recorded elapsed time, allocation, destination,
and charges where present. Allocated CPU-hours are duration times allocated
cores, not hardware utilization. Missing historical data is unavailable or
partial, never a zero reading.

Storage shows the measured local artifact inventory and provides project archive export/import. The measurement excludes database metadata, solver installations, logs, and unrelated disk files; it is not a cloud quota or a measure of free disk space. Archives carry the
available project inputs, configuration, results, provenance, and checksums;
restricted potential assets retain license rules. Keep independent backups of
important projects. A browser draft is a recovery aid, not the native database.
Signing out of Phynite Cloud pauses sync and keeps local files. Account changes must not resume
another account's pending uploads. Review conflicts explicitly instead of
silently overwriting a local or cloud revision.

| Storage question | Local application | Cloud service |
| --- | --- | --- |
| Where data lives | `~/.phynite-lab-research` by default, `~/.phynite-lab` for `--local`, or a custom `--data-dir`. Each uses SQLite and the filesystem. | Account-backed cloud project and artifact storage |
| What the Storage page measures | Inventoried project artifacts and archives | Cloud inventory and account quota |
| What is outside that measurement | Database metadata, solver/runtime installs, logs, browser cache, and other disk files | Provider-side service data and any unlisted account usage |
| Automatic cleanup | None for local artifacts; disk space is the practical limit | Hosted retention, tombstones, and Trash rules shown by the cloud service |

Local mode therefore has no fixed 10 GB allowance and no seven-day artifact
cleanup. QE `disk_io`, wavefunctions, and `tmp/` state can require many times
the size of a final output for bands, DOS, phonons, projected workflows, or
external interoperability. Keep intermediate state until downstream workflows
finish; retain the exact input, pseudopotential identity/checksum, provenance,
and state artifacts. Wannier90 is an external/manual workflow unless a native
integration is explicitly documented; see [Quantum ESPRESSO](https://www.quantum-espresso.org/documentation/)
and [Wannier90](https://wannier.org/documentation/). Export important projects
and keep an independent backup before cleanup or migration.

## Old bookmarks and troubleshooting

Old links to `/profile`, `/account/profile` and `/account/account` open **Account** at `/account`. The setup hashes below
work after `/local` or `/account/compute`.

| Setup hash | Destination |
| --- | --- |
| `#runtime`, `#your-computer` | Tools |
| `#pseudopotentials`, `#mlip` | Tools → Quantum ESPRESSO |
| `#materials-project` | Materials → Materials Project |
| `#cloud-compute` | Compute → Phynite Cloud |

`/local#ai`, `/account/ai-providers` and `/account/privacy#external-skills`
open **Settings → AI agents** at `/account/ai-agents#external-skills`.
`/local#cloud` opens Account and `/local#storage` opens
Storage. Other `/local` bookmarks open **Settings → Compute**.

If a control seems missing, confirm the app mode and current page. Native setup
belongs to the local npm app. Hosted worker pairing belongs to the website.
Run `phynite-lab doctor` for Research or `phynite-lab doctor --local` for the
offline workspace. Include the same `--data-dir` if you set one. Inspect the
exact runtime or job error and keep the failed log. For notification failures, check
site permission and keep the app open. For a theme that resets, verify browser
storage and whether the URL's origin changed.
