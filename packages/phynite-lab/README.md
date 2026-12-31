# Phynite Lab

A local computational materials-science workspace, released under GNU AGPL v3
only (`AGPL-3.0-only`). Source and build instructions are available at
https://github.com/phynite-lab/phynite-lab. Commercial use is permitted under the
license. Users interacting with a modified version over a network must be offered
its corresponding source, as required by AGPL section 13.

```sh
npm install -g phynite-lab
phynite-lab
```

npm installation needs no Phynite sign-in. On first launch, Research opens
in your browser. Choose **Connect to Phynite Lab** and keep the local tab
open. If a verification tab doesn’t open, choose **Open verification page**.
On **phynitelab.com**, enter the code shown in the local tab and approve this
computer with your Phynite Lab account. The website handles any Google sign-in.

The app restores a valid saved session on subsequent launches. If it expires,
choose **Reconnect to Phynite Lab** and approve the computer with the same
account. Signing out locks Research and keeps your files. Connecting leaves
sync and monitoring off.

**Upgrading?** Run `phynite-lab --local` for your original workspace or to
work offline without a login. Research opens a separate workspace and leaves
your earlier projects, runtime installations and credentials in place.

Requires Node.js 22.13 or later. Each published version ships matching native
packages for macOS
Apple Silicon (`darwin-arm64`), Linux ARM64
(`linux-arm64`) and Linux x64 (`linux-x64`, glibc >=2.39), including current
Omarchy/Arch Linux. Windows is supported through WSL2, which uses the Linux x64
package and launcher. Linux qualification runs on matching release builders;
direct testing on an arbitrary Omarchy desktop or Windows host is not claimed;
consult the release evidence for the targets exercised for the installed version.
npm selects the exact-version native platform optional package containing
the production app, frozen local core and Linux sandbox; it does not require
a global Python installation, AWS CLI, or Docker. Scientific solver runtimes are
installed separately in **Tools**.

On Omarchy, run the launcher as your normal desktop user. Its bundled bubblewrap
needs unprivileged user namespaces. A probe verifies filesystem and network
isolation before enabling manual LAMMPS runs. A blocked probe displays the
repair needed instead of weakening OS policy. Browser opening uses `xdg-open`;
`--no-open` also prints the local URL for manual opening.

The terminal prints the active `127.0.0.1` URL. If the preferred port is busy,
the launcher selects another available port. Press Ctrl+C to stop the app
without removing saved data.

| Profile | Start | Preferred port | Data directory |
| --- | --- | --- | --- |
| Research | `phynite-lab` or `phynite-lab --research` | 3024 | `~/.phynite-lab-research` |
| Local | `phynite-lab --local` | 3000 | `~/.phynite-lab` |

```sh
phynite-lab --no-open --port 3024
phynite-lab status
phynite-lab stop
phynite-lab doctor
```

Add `--local` to each command for the offline workspace. For a custom location,
use the same `--data-dir PATH` with every command. Choose an empty directory for
a new Research profile. The launcher refuses to open Research data with
`--local`. Repeating the launch command reopens the running instance.

No installer runs during npm installation. Keep npm optional dependencies enabled.
Incomplete or mismatched distributions fail with an actionable error rather than
falling back to development fixtures. `distribution.json` identifies the exact
public source commit and source archive for each installed release. The application
also provides a source link. Updated packages do not remove saved data:

```sh
npm install -g phynite-lab@latest
```

The launcher checks `https://registry.npmjs.org/phynite-lab/latest` without
credentials. Successful metadata is cached for up to six hours and an unavailable
registry response for five minutes. The update notice is informational only and
never runs npm for you. Offline use remains available; stop the current instance,
run the update command, and start it again. To verify the published metadata from
a terminal, run `npm view phynite-lab version` and inspect the installed launcher
with `phynite-lab --version`.

Complete English and Indonesian user documentation is available at
https://phynitelab.com/guide, including npm installation and updates, optional
external agent guides, Research monitoring, Cloud Sync, storage, QE intermediate
state, settings and troubleshooting. The guide links to the matching source and
downloadable Markdown copies.

Use the visual task paths in the guide to move from first launch to a verified
QE or MD run. Screenshots use a clean demo workspace and are reused in the
English and Indonesian guides with translated captions.

## First calculation

1. In **Tools**, select **Install** on **Quantum ESPRESSO** for DFT,
   **LAMMPS** for molecular dynamics or **OVITO** for analysis. The progress
   ring shows the download. Press its square to stop before verification. Phynite Lab selects a build
   for your computer. LAMMPS and OVITO share their download.
2. Quantum ESPRESSO includes SSSP PBE Precision and Efficiency. Choose the
   library for your calculation or provide exact UPF files. For manual MD,
   check **Tools → LAMMPS → Manual LAMMPS isolation** and verify your chosen
   force field, element mapping and license.
3. Review CPU, RAM and parallel jobs in **Settings → Compute**. This page also
   manages Slurm and OpenPBS profiles. Choose **Your computer** in the run
   review for a small local reference calculation.

Inspect the queued, running and final states, execution log, provenance,
checksums and numerical output. A preflight failure happens before the solver
starts and has no solver output. For a runtime failure, inspect the first solver
error, execution log and any retained artifacts.

## Storage and backups

Back up each profile separately. SQLite stores metadata and the filesystem
holds project artifacts, runtime installations and logs. The local Storage page measures only
inventoried project artifacts. It excludes SQLite metadata, installed solvers,
logs, and unrelated files, and local mode has no fixed 10 GB quota or automatic
seven-day cleanup. Available disk is the practical limit, so export important
projects and keep a separate backup.

QE intermediate state can dwarf the final output. `disk_io`, wavefunctions, and
`tmp/` files may be needed for bands, DOS, phonons, projected workflows, or
external interoperability. Keep them until downstream workflows finish and
retain the exact input, pseudopotential identity/checksum, provenance, and state
artifacts. Wannier90 remains an external/manual workflow unless an explicit
integration is documented: [QE documentation](https://www.quantum-espresso.org/documentation/),
[Wannier90 documentation](https://wannier.org/documentation/).

Cloud storage is separate from this disk-backed workspace. Cloud accounts have
their own quota, retention and Trash behavior. Signing in does not upload local
projects. Where available, enable Cloud Sync per project. **Compute → Phynite
Cloud** requires a separate input-transfer review for eligible accounts. Cloud
compute is unavailable in the Research profile.

## Workspace and Research

Open **Projects** to create a local project or resume work on Canvas.
**Materials** lets you inspect structures in 3D and import local files.
**Materials → Materials Project** is the only online database in the workspace.
Use your own API key for searches. **Tools** shows solver availability.
A missing runtime hides the corresponding new nodes while saved workflows
keep their existing nodes. **Labbook** holds local discussions.
The Labbook tab in a project opens its versioned Notes editor.

In Research, choose a team workspace before creating a project. All current
members can open it by name and move numbered nodes together. The team
service stores the title, update time, node positions and connections so the
canvas remains available when the creator is offline. Cursors and presence
are temporary. Node labels, parameters, inputs, files and raw results stay on the
originating computer. Team projects require the Research canvas service.

New team runs automatically appear in Research Memory with their final
state, a diagnostic category on failure and verified SCF energy per atom
or final MD sample when available. Scientific Compare records eligible
values and tolerance for the same team. Local and Personal projects and
earlier jobs stay outside this history. Files, inputs and logs stay local.

Use **Settings → Account → Live monitoring** to share ongoing progress,
computer status or approved prompts. Stopping monitoring for a selected
team project stops new summaries and leaves its published history intact.

Open **Labbook → Literature** for a public keyword, DOI or arXiv search. Bookmark papers to screen them together, write the reasons for your choices and save a Labbook draft. Only included papers enter the CSL JSON export. The separate `phynite-lab literature --public --stdio` MCP server provides public lookups without a local project grant.

See [local evidence](https://github.com/phynite-lab/phynite-lab/blob/main/docs/local-evidence.md) for scoped CLI, MCP and Python access, live run triage, Scientific Compare assessments, prompt grants and revocation. Recording needs both a reviewed Research destination and a connected submission hook or explicit MCP call.

The tour and **Settings → AI agents** offer optional text guides for Codex,
Claude Code and Antigravity. Each selected agent gets a `phynite-lab/SKILL.md`
file. In Settings you can read the guide, check its location and disable or
re-enable it per agent. Modified files stay untouched.
Manage sign-in and permissions in each agent. Installing a guide grants no
project access, configures no MCP server and starts no sharing. The workspace
has no built-in chat.

In **Settings → Skills**, search and filter materials science skills or create
your own. Personal skills stay in the local library until enabled. One switch
per skill controls all three agents together. Disable a personal skill
before editing or deleting it. Modified files and disabled
copies remain on disk. Managing skills does not upload projects.

[Workspace controls](https://github.com/phynite-lab/phynite-lab/blob/main/docs/workspace-experience.md)
and [settings](https://github.com/phynite-lab/phynite-lab/blob/main/docs/settings-preferences.md)
cover shortcuts, setup and data handling.

Third-party components retain their own licenses; see THIRD_PARTY_NOTICES.md in
the assembled release.
