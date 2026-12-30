import type { GuideSection } from './guide-content.ts';

export const productGuideSections: GuideSection[] = [
  {
    id: 'npm-local-app', group: 'Install & update', title: 'Install, update, and diagnose the npm app',
    intro: 'The npm app runs DFT, MD and analysis on your computer. The default Research profile requires a Phynite Lab account. Use phynite-lab --local for the separate offline profile. Neither profile needs Docker, a source checkout or global Python.',
    blocks: [
      { title: 'Install and start', visuals: [{ kind: 'screenshot', src: '/docs/guide/onboarding-workspace-desktop-dark.png', alt: 'Projects in the offline profile', caption: 'Use phynite-lab --local to open this profile without signing in.' }, { kind: 'icon', src: '/brand/phynite-mark-dark.png', alt: 'Phynite Lab mark', caption: 'The local launcher opens the workspace on your computer.' }], code: 'npm install -g phynite-lab@latest\nphynite-lab', paragraphs: [
        'This guide covers phynite-lab@{{LOCAL_NPM_VERSION}}. Node.js version {{NODE_REQUIREMENT}} is required. npm installs the launcher and the matching optional native application package for the host OS and CPU.',
        'Keep npm optional dependencies enabled. If a package manager was configured with --omit=optional or the selected platform package was removed, the launcher reports a missing runtime instead of silently using a development fixture.',
        'Run phynite-lab to open Research on loopback port 3024. The alias phynite-lab --research opens the same profile in ~/.phynite-lab-research.',
        'Choose Connect to Phynite Lab and keep the local tab open. In the browser, sign in with Google at phynitelab.com if prompted. Enter the code from the app within five minutes and approve this computer with your Phynite Lab account. The first-run tour introduces the workspace and offers optional external agent guides.',
        'Signing in does not upload projects, enable Cloud Sync or start monitoring. Signing out locks Research until you sign in again with the same account. Your local data stays on disk.',
        'Run phynite-lab --local to open your original offline profile on loopback port 3000. Its projects and solver installations stay in ~/.phynite-lab, separate from Research. Neither profile imports the other automatically.',
      ] },
      { title: 'Supported platforms', table: { headings: ['Platform', 'Package/runtime', 'Notes'], rows: [
        ['macOS Apple Silicon', 'darwin-arm64', 'Native arm64 package.'],
        ['Linux ARM64', 'linux-arm64', 'Requires glibc >=2.39 and verified user namespaces.'],
        ['Linux x64', 'linux-x64', 'Requires glibc >=2.39 (e.g. Ubuntu 24.04+, Arch Linux) and verified user namespaces.'],
        ['Windows', 'WSL2 linux-x64', 'Run npm and phynite-lab inside WSL2; a Windows-native solver is not installed.'],
      ] }, note: 'The package declares darwin/linux and arm64/x64 targets. A platform is supported only when its native runtime, isolation probe, and scientific checks pass; package availability alone is not a qualification.' },
      { title: 'Launcher commands and workspace identity', code: 'phynite-lab status\nphynite-lab doctor\nphynite-lab stop\nphynite-lab --local --no-open --port 3000 --data-dir /path/to/workspace', paragraphs: [
        'The default command starts the service in the foreground. --no-open prints the loopback URL without opening a browser. --port requests a port; if it is already used, the launcher selects an available loopback port and reports the actual origin. --data-dir gives each workspace its own database, projects, runtimes, and logs.',
        'status reports the healthy instance for that data directory. stop asks the instance owned by that workspace to shut down cleanly. doctor checks distribution identity, service readiness, data paths, and startup diagnostics. Launching the same workspace again reuses its healthy instance instead of starting a duplicate.',
        'For the offline profile, add --local to each command, for example phynite-lab status --local. Repeat the same --data-dir when using a custom path. Use an empty directory for a new Research profile. A Research directory cannot be opened with --local.',
        'To enable monitoring, open Settings → Account in the app. Choose the destination and projects. Review the metadata and confirm your selection. Installing a skill does not start monitoring.',
      ] },
      { title: 'Update without losing projects', code: 'npm install -g phynite-lab@latest\nphynite-lab --version', steps: [
        'Finish or cancel active jobs and stop the current instance.',
        'Run the npm update command from the same Node installation that owns the global package.',
        'Reopen the app and check solver readiness under Tools → Runtimes.',
        'If startup fails, run phynite-lab doctor for Research or phynite-lab doctor --local for offline work. Inspect the logs in the selected data directory. Reinstalling the package preserves both profiles.',
      ], paragraphs: [
        'The local app may show an update notice after checking https://registry.npmjs.org/phynite-lab/latest. A successful check is cached for up to six hours; an unavailable or invalid response is retried after about five minutes. The check sends no project data or credentials, does not install anything automatically, and never blocks local work while offline.',
      ] },
      { title: 'Common npm startup fixes', table: { headings: ['Symptom', 'Check'], rows: [
        ['Node version rejected', 'Run node --version and install a Node.js version satisfying {{NODE_REQUIREMENT}}.'],
        ['Missing runtime package', 'Reinstall with optional dependencies enabled; check the package target reported by doctor.'],
        ['Port already used', 'Use --no-open, follow the printed port, or choose --port with a free value.'],
        ['Projects are missing', 'Use phynite-lab --local for previous offline projects. For a custom path, check the profile and --data-dir together.'],
        ['Startup service stopped', 'Run status and doctor, then read logs/<service>.log in the data directory.'],
        ['Update is unavailable', 'Continue offline, check npm/network later, and retry; the notice is informational.'],
      ] }, links: [{ label: 'Local distribution reference', href: '/guide/local-compute' }, { label: 'Troubleshooting and recovery', href: '/guide/troubleshooting' }] },
    ],
  },
  {
    id: 'ai-providers', group: 'External skills', title: 'Use Phynite Lab with an external AI agent',
    intro: 'The optional phynite-lab skill is a text guide for Codex, Claude Code, or Antigravity. Ask questions in the external agent. You can use all scientific tools without installing a skill.',
    blocks: [
      { title: 'Install a skill on this computer', steps: [
        'Open the welcome tour or go to Settings → AI agents. In Settings, read the bundled guide and check the destination for your agent.',
        'In the tour, select your agents and choose Install selected. In Settings, choose Install beside each agent. Phynite Lab writes a SKILL.md file in the selected skill folder. Other tools may read the shared Codex folder.',
        'Open your agent separately and check that it lists phynite-lab. Manage sign-in and permissions in that agent.',
      ], links: [{ label: 'AI agents', href: '/account/ai-agents#external-skills' }] },
      { title: 'Review a calculation plan', paragraphs: [
        'In the agent, ask the phynite-lab skill which Canvas nodes you need for a density of states calculation. Describe your available tools and the convergence checks you have already made.',
        'Compare the suggestion with your actual structure, input units and solver settings. Check the compute target before you submit a run in Phynite Lab.',
        'Installing the skill does not configure MCP, grant access to projects or runs, or upload files. Check the permissions your agent already has before sharing research data.',
      ] },
      { title: 'Check installation status', bullets: [
        'Open the agent details to copy the path. Refresh to check the folder again.',
        'You can disable a matching guide and enable it again later. Phynite Lab leaves edited files untouched. Manage access to your data in the external agent.',
        'Installed means the guide file matches this version. It does not verify the external agent or a scientific runtime.',
        'In use means an existing folder or file was left untouched. Review its contents before deciding how to proceed.',
        'Unavailable means the installer could not safely use this location. You can skip this step and continue working locally.',
      ] },
      { title: 'Manage materials science skills', steps: [
        'Open Settings → Skills. Search and filter the local library for a built-in skill such as a convergence check. Read its instructions before enabling it.',
        'To create a personal skill, enter a name, a short description and instructions. A band structure checklist might ask for the sampling path, energy reference and pseudopotential checksums. Leave credentials and private data out of the text.',
        'Saving keeps the skill in your local library. One switch per skill controls Codex, Claude Code and Antigravity together. Turn it on to install the same instructions in all three folders. This does not upload projects, start a chat or run a solver.',
        'Disable a personal skill for all agents with the same switch before you edit or delete it. Turn it back on to install the new version. Disabled copies remain on disk after deletion. Phynite Lab leaves modified files untouched.',
      ], links: [{ label: 'Skills', href: '/account/skills' }] },
    ],
  },
  {
    id: 'cloud-sync', group: 'Phynite Cloud', title: 'Phynite Cloud, Cloud Sync, and online compute',
    intro: 'Connecting this computer to your Phynite Lab account opens Research. Monitoring is optional. Signing in does not upload files, start Cloud Sync or move your previous offline projects.',
    blocks: [
      { title: 'Local, Cloud Sync, and cloud compute', visuals: [{ kind: 'screenshot', src: '/docs/guide/cloud-account-desktop-dark.png', alt: 'Phynite Cloud account settings page', caption: 'Cloud login remains separate from local compute.' }, { kind: 'diagram', src: '/brand/phynite-mark-light.png', alt: 'Phynite Cloud connection mark', caption: 'Cloud services are optional connections layered over local work.' }], table: { headings: ['Choice', 'What happens'], rows: [
        ['phynite-lab --local', 'The offline profile opens without sign-in and keeps projects, inputs, results and runtimes in its own directory.'],
        ['Research', 'After connecting this computer, review the workspace and selected projects in Settings → Account before enabling monitoring. Signing out locks the profile and pauses reporting.'],
        ['Cloud Sync', 'Enabled per project after reviewing scope, size, and quota. Syncs approved project revisions and artifacts.'],
        ['Compute → Phynite Cloud', 'Cloud compute is unavailable in Research. In an eligible profile, review job inputs and dependencies before transfer. A cloud run leaves project sync unchanged.'],
      ] } },
      { title: 'Sync lifecycle and conflicts', steps: [
        'These steps apply to an existing Cloud Sync connection in Settings → Account. Opening the separate Research profile does not enable Cloud Sync.',
        'Open the project sync control, review the files, size, quota, and retention shown, then enable Cloud Sync explicitly.',
        'Let the persistent outbox finish. Interrupted transfers resume with checksums; a cloud revision is published only after its snapshot artifacts are verified.',
        'If another device changed the project, compare local and cloud revisions before choosing use local, use cloud, or save as a copy.',
        'Use Trash for cloud deletion. A tombstone and retention window protect the cloud copy; disabling sync keeps local and cloud copies, and logout stops sync without deleting local data.',
      ] },
      { title: 'Account boundaries and billing', paragraphs: [
        'Sync queues and account mappings belong to the signed-in Cloud account. Switching accounts does not continue uploads created by another account.',
        'Open Settings → Account → Billing to review your Quanta balance and storage in Research. Cloud quotas and retention are separate from local disk space. A purchase does not start a job automatically.',
        'MD Cloud is unavailable until a supported service is shown in the current catalog. Do not infer availability from a local MD runtime.',
      ], links: [{ label: 'Account settings', href: '/account' }, { label: 'Usage and quota', href: '/account/usage' }] },
    ],
  },
  {
    id: 'storage-backup', group: 'Storage & backups', title: 'Storage, export, backup, and large QE state',
    intro: 'Local storage is the disk available to the selected workspace. Cloud storage is an account service with its own quota and retention policy.',
    blocks: [
      { title: 'What local Storage measures', visuals: [{ kind: 'screenshot', src: '/docs/guide/storage-archives-desktop-dark.png', alt: 'Storage and project archive settings page', caption: 'Storage inventory and archive actions are shown separately from disk capacity.' }], table: { headings: ['Counted', 'Outside the project inventory'], rows: [
        ['Inventoried structures, inputs, configurations, completed results, trajectories, and project archives.', 'SQLite metadata, installed solver/runtime files, worker logs, browser cache, and unrelated files on the disk.'],
        ['Intermediate state retained as a project artifact.', 'Operating-system free space and other applications’ data.'],
      ] }, paragraphs: ['Research stores data in ~/.phynite-lab-research. The --local profile uses ~/.phynite-lab. Set --data-dir for a custom location. Local mode has no fixed 10 GiB quota and does not automatically delete artifacts after seven days; free disk space is the practical limit.'] },
      { title: 'QE intermediate files and wavefunctions', bullets: [
        'disk_io settings and temporary state can be much larger than the final SCF summary.',
        'Wavefunction and tmp data may be required for bands, DOS, phonons, projected workflows, checkpoints, or external interoperability.',
        'Do not remove intermediate state until every downstream workflow finishes. Keep the exact input, pseudopotential identity and checksum, provenance, and state artifacts together.',
        'Wannier90 is an external/manual workflow unless a separately documented native integration is available; follow its official handoff requirements.',
      ], links: [{ label: 'Quantum ESPRESSO documentation', href: 'https://www.quantum-espresso.org/documentation/' }, { label: 'Wannier90 documentation', href: 'https://wannier.org/documentation/' }] },
      { title: 'Export, import, and backup', steps: [
        'Export the project archive from Settings → Storage before moving a workspace or making a destructive change.',
        'Keep a second backup outside the active data directory, including exact inputs, potential identities/checksums, provenance, and intermediate state needed by downstream work.',
        'Import into a new data directory first and verify structures, configurations, results, and checksums before replacing the working copy.',
        'Use Source package export for figures; it does not replace the project archive or solver runtime backup.',
      ], links: [{ label: 'Storage settings', href: '/account/storage' }] },
    ],
  },
  {
    id: 'settings-reference', group: 'Settings & preferences', title: 'Settings, preferences, account and usage',
    intro: 'Settings separates device preferences, scientific compute, Cloud account state, usage, storage, and privacy.',
    blocks: [
      { title: 'Choose the right page', visuals: [{ kind: 'screenshot', src: '/docs/guide/appearance-settings-desktop-dark.png', alt: 'Appearance settings page', caption: 'Settings are separated into focused pages for device and account controls.' }], table: { headings: ['Page', 'Purpose', 'Where it is stored'], rows: [
        ['Appearance & language', 'Theme, accent, density, text size, reduced motion, and language.', 'This browser/device.'],
        ['Keyboard shortcuts', 'Supported application bindings.', 'This browser/device.'],
        ['Notifications', 'Job/runtime alerts and desktop permission.', 'This browser/device; hosted delivery follows account state.'],
        ['Settings → Compute', 'CPU, RAM and parallel job limits, plus HPC cluster profiles.', 'Local workspace.'],
        ['Tools', 'Install solvers, check runtime availability and manage pseudopotentials.', 'Local workspace.'],
        ['Materials → Materials Project', 'Set up or test the Materials Project API key.', 'OS credential store when available, otherwise the current session.'],
        ['Compute → Phynite Cloud', 'Check remote compute availability and review job transfers.', 'Cloud account, when available.'],
        ['AI agents', 'Install, disable or re-enable the Phynite Lab guide.', 'Selected local skill folders.'],
        ['Skills', 'Browse or create skills and turn each one on or off for all agents at once.', 'Local library and all three agent folders.'],
        ['Account', 'Name, photo, research details, monitoring, billing and sign-out.', 'Research manages the photo. Your display name and research details stay on this computer.'],
        ['Usage', 'Recorded scientific jobs.', 'Execution records.'],
        ['Storage / Privacy', 'Project inventory, archives, session, and local data boundaries.', 'Local workspace and browser.'],
      ] } },
      { title: 'Theme, notifications, and shortcuts', paragraphs: [
        'Appearance changes apply immediately and remain device-only unless the page explicitly offers a Cloud account default. Light, dark, system, accent, density, code text size, reduced motion, and language can be customized independently.',
        'Notification preferences control local job/runtime alerts and browser permission. They do not create a Cloud session or upload project data.',
        'Keyboard changes apply only to supported application bindings in the current browser. Native browser and operating-system shortcuts may still take precedence.',
      ] },
      { title: 'Your account on this computer', paragraphs: [
        'Open Settings → Account and choose Edit next to Research details. Display name starts with your Google name. Type the name you want to use in the app.',
        'You can also edit your institution, role and research area. Choose Save changes. These edits stay on this computer and leave your Google and Research accounts unchanged.',
        'On desktop, choose Change photo to open Research and update the photo shared by your account menu and Personal workspace.',
        'On the same page, manage monitoring, open Billing or choose Sign out. Signing out locks Research and keeps your projects. The separate --local workspace opens without an account.',
        'Manage any external agent account in the agent itself.',
      ] },
    ],
  },
];
