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
installed separately in **Modules**.

On Omarchy, run the launcher as your normal desktop user. Its bundled bubblewrap
needs unprivileged user namespaces. A probe verifies filesystem and network
isolation before enabling manual LAMMPS runs. A blocked probe displays the
repair needed instead of weakening OS policy. Browser opening uses `xdg-open`;
`--no-open` also prints the local URL for manual opening.

The application binds to `127.0.0.1`, opens a browser, and keeps user data in
`~/.phynite-lab`. A busy default port is replaced with an available local port.
Press Ctrl+C to stop the application without removing saved data.

```sh
phynite-lab --no-open --port 3000 --data-dir /path/to/workspace
phynite-lab status
phynite-lab stop
phynite-lab doctor
```

Use the same `--data-dir` for status, stop, and doctor when using a custom location.
Repeating the launch command opens the existing instance for that data directory.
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

1. Open **Modules → Browse**. Select **Quantum ESPRESSO** for DFT or
   **LAMMPS** for MD. LAMMPS and **OVITO** share a runtime. Choose **Install**,
   review the platform, download size and disk budget, then **Install runtime**.
2. Verify solver readiness in **Modules → Runtimes**. For manual LAMMPS,
   check **Modules → LAMMPS → Manual LAMMPS isolation**. For DFT, open
   **Modules → Quantum ESPRESSO → DFT pseudopotentials** to install the selected
   library or provide exact UPF inputs in your calculation.
3. Review CPU, RAM and parallel jobs in **Settings → Compute**. This page also
   manages Slurm and OpenPBS profiles. Choose **Your computer** in the run
   review for a small local reference calculation.

Inspect the queued, running and final states, execution log, provenance,
checksums and numerical output. A preflight failure happens before the solver
starts and has no solver output. For a runtime failure, inspect the first solver
error, execution log and any retained artifacts.

## Storage and backups

The default workspace is `~/.phynite-lab`; pass `--data-dir` to use another
location. SQLite is the metadata store and the filesystem holds project
artifacts, runtime installations, and logs. The local Storage page measures only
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
Use your own API key for searches. **Modules** shows solver availability.
A missing runtime hides the corresponding new nodes while saved workflows
keep their existing nodes. **Labbook** holds local discussions.
The Labbook tab in a project opens its versioned Notes editor.

Local work needs no login. To use a separate Research profile, start
`phynite-lab --research` and choose **Continue with Google**. Its default
directory is `~/.phynite-lab-research`. Open **Settings → Account** to review
the destination and projects before enabling monitoring. Signing in alone
does not share your projects. Run `phynite-lab stop --research` to stop that
instance. Your original local profile remains available with `phynite-lab`.

The tour and **Settings → Privacy & session → External coding agents** offer
optional text guides for Codex, Claude Code and Antigravity. Each selected
agent gets a `phynite-lab/SKILL.md` file. Existing folders are left intact.
Manage sign-in and permissions in each agent. Installing a guide grants no
project access, configures no MCP server and starts no sharing. The workspace
has no built-in chat.

[Workspace controls](https://github.com/phynite-lab/phynite-lab/blob/main/docs/workspace-experience.md)
and [settings](https://github.com/phynite-lab/phynite-lab/blob/main/docs/settings-preferences.md)
cover shortcuts, setup and data handling.

Third-party components retain their own licenses; see THIRD_PARTY_NOTICES.md in
the assembled release.
