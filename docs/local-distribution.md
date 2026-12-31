# Local application distribution

The public local application's source of truth is
https://github.com/phynite-lab/phynite-lab. Phynite-owned local code is GNU AGPL
v3 only (`AGPL-3.0-only`); third-party components keep their own licenses.
The hosted implementation remains in the separate private development repository.
The package templates are deliberately incomplete: npm prepack refuses a package
without its release manifest, corresponding-source metadata and required notices.
Commands below assemble reviewable artifacts; none publishes or deploys a service.

For the user-facing installation path, start with the bilingual guide at
https://phynitelab.com/guide/npm-local-app. It includes annotated screenshots
from a clean demo workspace, platform-specific launcher commands, update
notices, and recovery steps. The guide's **Compute paths** topic explains how
the local npm runtime differs from the optional hosted worker.

## Launch profiles

Installing with npm needs no Phynite sign-in. Starting the application opens
Research by default. On first launch, open the local URL printed in the
terminal and [connect this computer](#connect-to-phynite-lab). Later launches
restore a valid saved session. Signing out locks Research and keeps its files.
Connecting does not enable monitoring or project sync.

| Command | Profile | UI port | Data directory |
| --- | --- | --- | --- |
| `phynite-lab` | Research | 3024 | `~/.phynite-lab-research` |
| `phynite-lab --local` | Local, usable offline | 3000 | `~/.phynite-lab` |
| `npm run dev:local` | Research development | 3025 | `~/.phynite-lab-research-dev` |
| `npm run dev:local -- --local` | Local development | 3001 | `~/.phynite-lab-dev` |

The `--research` flag remains an alias for the default. To open your previous
local projects without signing in, use `--local`. Each profile keeps its own
database, solver installations and credentials. To start a new Research
profile with `--data-dir`, choose an empty directory. The launcher refuses to
open an existing Research directory with `--local`.

The packaged launcher opens a browser and selects another loopback port if
the preferred one is busy. `--no-open` prints the address without starting a
browser. Piped output and `NO_COLOR=1` give a plain startup line. To inspect,
diagnose or stop Research, use `phynite-lab status`, `phynite-lab doctor` or
`phynite-lab stop`. Add `--local` for the offline profile and repeat any
custom `--data-dir`.

For a [development checkout](../README.md#develop-and-contribute), open the
printed URL manually. If a port is busy, pass `--port` for the UI or
`--api-port` for the core after npm's `--` separator.

## Native builds

Build the standalone app and frozen core on each exact target, using the source
commit that will be published. See `docs/native-runtime-releases.md` for scientific
solver downloads and qualification. They are separate from npm installation.

```sh
npm ci
npm run build:local
python -m pip install -r scripts/local-core-requirements.txt
python scripts/build-local-core.py
```

The isolated core build environment needs pinned build dependencies. End users
need neither that environment nor Python, AWS CLI, Docker, a compiler, or a source
checkout. The frozen core may include only the reviewed local dependency graph.
Do not assemble a release using stale cores or application output from another
commit or platform. Solver scientific libraries belong in the optional runtime,
not the npm package. Do not include restricted pseudopotentials or potentials.

The published npm release ships `darwin-arm64` (macOS Apple Silicon), `linux-arm64`,
and `linux-x64` (glibc >=2.39, including modern Arch Linux and Ubuntu 24.04+).
Windows WSL2 uses the Linux x64 package because WSL2 reports that native platform
to Node and npm. Each native package is built and qualified on its matching runner.
A target is supported only after actual native installation, isolation and
scientific reference tests pass. A cross-platform dependency solve is insufficient.

## Arch Linux / Linux x64

Use Node.js >=22.13 and npm from your preferred user-managed Node installation.
Install with `npm install -g phynite-lab`, then run `phynite-lab` in the normal
desktop session. After approving this computer, open **Tools → Browse**. Choose
**Quantum ESPRESSO** for DFT or **LAMMPS** for the shared LAMMPS and OVITO
installation. Choose **Install** once. The tool shows download progress and
verifies the selected build and its dependencies.
No solver, Docker, global Python or administrator command runs during npm
installation. Do not omit npm optional dependencies.

The Linux x64 package requires glibc >=2.39. It carries its own non-setuid
bubblewrap and libcap rather than depending on an Ubuntu package manager. Runtime
packages pin their full native library closure. The desktop session opens
the local app through `xdg-open`. Use `phynite-lab --no-open` and the printed URL
if no default browser is configured. Updates preserve both profile directories.

Packaged local releases check npm for a newer version in the background (at most
once every six hours after a successful check). The web notice shows the installed
and available versions, release notes, and a copyable
`npm install -g phynite-lab@latest` command. Finish or cancel active jobs, stop the
app, update in the terminal, and reopen it. Updates are never installed
automatically. Offline checks do not block local work; the request sends no
project data or account credentials. Development checkouts do not check npm.

The check reads only the public `latest` package metadata, uses a short timeout,
and bounds the response. A registry failure is shown as unknown and cached only
briefly, so it never blocks local work. Verify the installed launcher with
`phynite-lab --version` and compare it with `npm view phynite-lab version` after an
update. The launcher does not silently downgrade or replace an active runtime.

Unprivileged user namespaces must be available in the running kernel and policy.
**Tools → LAMMPS → Manual LAMMPS isolation** shows the result of the real
write/network confinement probe. A disabled namespace or security-policy
restriction blocks manual MD and runtime setup with
its actual diagnostic. The application never disables those restrictions. The
qualification environment uses an exact-path, ephemeral AppArmor fixture rather
than a global sysctl change; this fixture is never installed on users' machines.
Direct testing across every Linux desktop environment is not part of this release's evidence; native qualification uses Ubuntu 24.04 x64.

## A run fails before the solver starts

Check the [launch profile](#launch-profiles) first. Runtime installations
belong to the selected data directory, just like its projects. Install the
required DFT or MD/analysis runtime through **Tools** in the active profile.
Copying a scientific environment across directories can break native library
references to its installation location.
Quantum ESPRESSO installs SSSP Precision and Efficiency with the compatible
solver. The installer checks the official pinned archives and their checksums
before activation. The files and their licenses remain in this data directory;
they are not redistributed in the npm package. Explicitly uploaded UPF files do
not require installing an SSSP library. Missing selected models block the run
review before creating an attempt.

The run review checks the requested capability against the live local worker.
Missing or offline solvers block Start before a run is created. Reusable results
and nodes that need no compute remain usable. Wait for installation and worker
validation to finish, then start a new run. A saved Cloud target cannot execute
through the local workflow runner. Choose **Your computer** or, in an eligible
local profile, open **Compute → Phynite Cloud** to review a saved DFT calculation.
Cloud compute is unavailable in the Research profile.

Execution result retains the job's failure reason and log tail. Downloadable log
artifacts remain available when the worker produced them. A preflight rejection
has no solver log because the solver never started. Inspect the displayed reason
and the selected data directory's `logs/worker-*.log` for worker startup failures.

## Local storage and QE intermediate state

Research defaults to `~/.phynite-lab-research` and `--local` to `~/.phynite-lab`.
Use `--data-dir` for a custom directory and back up each profile separately.
SQLite stores metadata and the filesystem holds project artifacts. The Storage page reports only inventoried project artifacts. It does
not include SQLite metadata, solver/runtime installations, worker logs, browser
cache, or unrelated files on the disk. Local mode has no fixed 10 GB quota and
does not automatically delete artifacts after seven days. Available disk is the
practical limit; export important projects and keep a separate backup.

| Counted in local Storage | Outside local Storage measurement |
| --- | --- |
| Project inputs, results, trajectories, and export archives that are inventoried | SQLite database, solver/runtime installs, logs, browser cache, and other disk files |

QE `disk_io` and intermediate output can consume much more space than a final
SCF result. Wavefunction and `tmp/` files may be required for bands, DOS,
phonons, projected calculations, checkpoints, or external interoperability. Do
not remove them until downstream workflows finish. Preserve the exact input,
pseudopotential identity and checksum, provenance, and state artifacts together.
Wannier90 is an external/manual workflow unless a separately documented native
integration exists; consult the [official Quantum ESPRESSO documentation](https://www.quantum-espresso.org/documentation/)
and [official Wannier90 documentation](https://wannier.org/documentation/).

Cloud storage is a separate account-backed service with its own quota, hosted
retention, and Trash rules. Cloud login does not upload local projects; Cloud
Sync is explicitly enabled per project. Cloud compute has its own transfer
preview and does not turn on project sync.

## Assemble separate launcher and platform packages

```sh
npm run package:local -- \
  --core darwin-arm64=/build/mac-arm/phynite-core \
  --standalone darwin-arm64=/build/mac-arm/standalone \
  --notices darwin-arm64=/build/mac-arm/THIRD_PARTY_NOTICES.md \
  --source-commit FULL_PUBLIC_SOURCE_COMMIT \
  --output /path/to/new-release
```

Repeat `--core`, `--standalone` and `--notices` with explicit target names for a
multi-platform assembly. Each platform gets its own native app, bundled production
Node dependencies, frozen core, AGPL license, third-party notices and checksum
manifest. Native dependency trees must be built on that platform, not copied from
another operating system. The output directory must not already exist.

Linux also requires `--bootstrap linux-x64=/path/to/reviewed/bootstrap` (or
`linux-arm64`). The directory contains `manifest.json`, the non-setuid `bwrap`
executable and any private libraries, licenses and source references. Its manifest
identifies the exact target and each tool/library checksum. The assembler hashes
the manifest in the platform release; the launcher passes its verified directory
to the native core. Real isolation probes remain mandatory. Packaged bubblewrap
cannot override disabled user namespaces or AppArmor policy, and the app never
runs sudo or disables those protections automatically.

An assembly produces:

- `phynite-lab/`: universal launcher, license, source metadata and one exact-version
  optional dependencies named `phynite-lab-runtime-<target>`.
- `phynite-lab-runtime-<target>/`: each supplied platform package, marked with npm
  `os` and `cpu`, with production dependencies declared as bundled.
- `assembly.json`: version, public source metadata and produced package inventory.

No app or scientific runtime download runs from npm lifecycle scripts. Publish all
qualified platform packages for the version before the launcher. Installing with
npm optional dependencies disabled produces an explicit missing-runtime error.

The assembler's `--source-commit` must identify a full commit in the public source
repository. Manifests record that commit, browser source URL and source archive URL;
the launcher checks that its platform package matches both version and source.
The source archive must contain the complete corresponding source and build scripts
for the published binaries. Provide the source link in the UI and package README.
The release process must verify this correspondence, third-party license notices,
native libraries and any applicable source-distribution obligations; collecting
package license strings alone does not establish compliance.

## Settings navigation

Use the [workspace sidebar](workspace-experience.md) for scientific tools
and the Settings sidebar for device and account preferences.

| Page | Local application |
| --- | --- |
| `/workspace?view=modules` | Tools catalog, automatic installation, QE pseudopotentials, optional MACE setup and manual LAMMPS isolation |
| `/workspace?view=materials&tab=materials-project` | Database access and search for Materials Project, the only online database in the workspace |
| `/workspace?view=compute` | Local readiness, HPC profiles, jobs and optional Phynite Cloud input review |
| `/account/appearance` | Device system/light/dark theme, accent, custom colors, density, interface/code text size, reduced motion, language |
| `/account/keyboard` | Supported shortcut bindings in this browser |
| `/account/notifications` | Job/runtime alerts and optional desktop permission |
| `/account/compute` | CPU, RAM (MiB), parallel jobs and HPC cluster profiles |
| `/account` | Identity, research details, connection, monitoring, billing and per-project sync for eligible Cloud connections |
| `/account/ai-agents` | Installation and status of the original Phynite Lab guide for each agent |
| `/account/skills` | Search and filter materials science skills, manage personal skills and switch each skill on or off for all agents at once |
| `/account/usage` | Recorded scientific-job time and resources |
| `/account/storage` | Local project archives and storage inventory |
| `/account/privacy` | Local privacy and session information |

When connected to Research, **Account** uses your Personal photo and defaults
to your Google name. You can [change the display name](settings-preferences.md#find-the-right-page)
for this computer. Research billing opens `https://research.phynitelab.com/#personal/billing`.
Appearance and keyboard are browser
preferences, independent of cloud accounts and workspace data. See [settings
and preferences](settings-preferences.md#old-bookmarks-and-troubleshooting)
for legacy bookmarks. Old AI settings links now open external agent guides.
Installing a guide adds a selected text file without granting project access,
configuring MCP or enabling monitoring.

## Optional Cloud configuration

By default the assembler embeds only the public metadata from
`config/phynite-cloud.public.json`: exactly `apiOrigin`, `region` and `clientId`.
Use `--offline-only` to omit Cloud and start that build with
`phynite-lab --local`. This build cannot connect to Phynite Lab.
Use `--cloud-config PUBLIC_JSON` to select another reviewed public
configuration. These options are mutually exclusive. The assembler
never reads development `.env` files, copies the configuration file, or accepts
credentials/client secrets. The launcher discards inherited Phynite/AWS settings
and supplies only verified release metadata server-side. Connecting does not enable
Cloud Sync or upload a local project automatically.

### Connect to Phynite Lab

Run `phynite-lab` to start Research. From the offline profile, **Settings →
Account → Open Research workspace** opens it separately. In development,
start the default Research preview first.

1. Choose **Connect to Phynite Lab** on the Research welcome screen. Keep
   the local tab open so you can see the code.
2. If a verification tab doesn’t open, choose **Open verification page**.
   On **phynitelab.com**, enter the code within five minutes. Keep it private.
3. Approve this computer with your Phynite Lab account. The website handles
   any Google sign-in. Return to the local tab to use Research.

Choose **Cancel** to discard a pending request. If the code expires, connect
again to get a new one. If prompted to finish account setup, do so at
[Phynite Lab](https://research.phynitelab.com/) and connect again.
If your session expires, choose **Reconnect to Phynite Lab** and repeat the
approval with the same account.

New runs in a team project automatically contribute final states and
verified measurements to [Research Memory](workspace-experience.md#research-memory).
Only members of that team can read them.

To share live progress, open **Settings → Account → Live monitoring**. Select a
destination and projects. Choose **Review monitoring**, check the scope and
confirm with **Enable monitoring**. Project files, inputs, outputs and logs
stay local. See [monitoring permissions](../README.md#optional-research-monitoring).
Use `phynite-lab stop` to stop Research and `phynite-lab stop --local` to
stop the offline instance.

The native core creates the PKCE verifier and nonce. It exchanges the one-time
code directly over HTTPS and checks the token claims and the authenticated
owner returned by the federated API. The browser never receives cloud tokens
from the local API. The app uses the OS credential store when available and
keeps credentials in memory otherwise. In the latter case, reconnect
after restarting. Signing out locks Research, pauses reporting, clears local
credentials and requests revocation of this client's refresh token. In
eligible local profiles, signing out also pauses sync. A transfer in progress
may finish its current chunk before stopping. If the server rejects a session,
transfers pause until you reconnect. All local project files remain on this
computer.

### Cloud Sync in eligible local profiles

Cloud Sync and cloud compute are separate from Research monitoring. The
federated account service determines eligibility. Existing native sessions
retain their original service permissions. Return to the app to refresh workspace membership.
Accounts without access can still open the dashboard.

Select one or more projects and choose **Review selection**. Check the
destination account, maximum upload, remaining quota and excluded assets.
The estimate counts each shared chunk once. An unchanged project that was
previously acknowledged can **Resume sync** even with no storage left.
**Enable sync and upload** queues only the changed projects. If the account,
project contents or available storage changes, review the selection again.
An enabled project includes configurations, inputs, conversations and
completed results. Its future edits sync automatically while connected.
Returning to the same owner resumes only previously enabled projects.
New projects start locally. Use **Disable sync** to stop future transfers.
Offline edits stay local until reconnection. A conflict pauses the project
until you choose the local version, the cloud version or a separate copy.

## Pack, inspect and accept

Pack each output package from inside its directory. This retains npm bundled
production dependencies reliably. Inspect `npm pack --dry-run` before packing.

```sh
cd /path/to/new-release/phynite-lab-runtime-darwin-arm64
npm pack --pack-destination /path/to/tarballs
cd /path/to/new-release/phynite-lab
npm pack --pack-destination /path/to/tarballs
```

The acceptance script installs the launcher and the host platform tarball offline
into a clean prefix, with no source checkout, user credentials, global Python or
Docker. It requires an already installed Chromium and a real frozen native core;
process fixtures are rejected by executable magic. It never downloads a browser.
Set `RELEASE_VERSION` from `packages/phynite-lab/package.json` and make sure the
same version is present in every optional runtime package before packing.

```sh
node scripts/smoke-local-distribution.mjs \
  --tarball /path/to/tarballs/phynite-lab-$RELEASE_VERSION.tgz \
  --runtime-tarball /path/to/tarballs/phynite-lab-runtime-darwin-arm64-$RELEASE_VERSION.tgz \
  --output /path/to/new-evidence
```

Use `--browser-executable PATH` for a reviewed system Chromium. Browser checks cover
the default Research welcome screen, blocked project reads and writes before
device approval, `--local` work without login, external guide installation in a
disposable home, compute budgets, legacy setup links,
structure bytes, project/workflow persistence, archive export/import, restart,
desktop/mobile layouts and same-origin/Host boundaries. Solver references,
actual Cloud behavior, AI providers and other OS/WSL2 targets
remain separate required gates. Never mark those tests passed from this smoke alone.

## Launcher/core contract

The launcher invokes the verified core with `--data-dir`, `--port`, `--ui-origin`.
Readiness is `{"ready":true,"environment":"local"}` from `/__local/health`.
The core writes mode-0600 `core-service.json` in the user data directory with
`token`, `origin` and `uiOrigin`; only the Node child receives the token. Never put
it in a URL, package, log, browser storage or project archive.

`PHYNITE_NATIVE_TOOLS_DIR`, `PHYNITE_RELEASE_SOURCE_COMMIT` and
`PHYNITE_RELEASE_VERSION` are set from validated release metadata, not inherited
shell settings. The core/web monitor `PHYNITE_PARENT_PID` and stop if orphaned.
All listeners bind loopback; authenticated instance control never signals a PID
from an unverified stale file. Shutdown retains the selected profile's data.
Release preparation is a deliberate manual operation: assemble the exact source
commit, run the package, browser, scientific, sandbox, and license checks, inspect
the manifests, then publish the immutable packages in platform order. No push or
CI job publishes a release. Users update with `npm install -g phynite-lab@latest`.

## Launcher AI executor

This compatibility service is separate from [external coding agent guides](local-ai.md).
The workspace has no embedded chat. `npm run build` also bundles the TypeScript
AI engine for Node 22 with esbuild.
`package:local` includes its input/checksum manifest in the launcher package.
The launcher validates the bundle, waits for its private core registration, then
starts the web service. See [parallel AI](parallel-ai.md) for lifecycle, budgets,
qualification, and the distinction between synthetic and actual provider evidence.
