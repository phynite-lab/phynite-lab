# External coding agents

Work with Codex, Claude Code or Antigravity outside
Phynite Lab. During the welcome tour, choose your agents, review the paths and
select **Install selected**. To do this later, open **Settings → AI agents**.
Review the bundled instructions and choose **Install** for each agent you
want to use. You can skip this step and use the scientific tools without an
external agent.

| Agent | Text guide installed for the current user |
| --- | --- |
| Codex | `~/.agents/skills/phynite-lab/SKILL.md` |
| Claude Code | `~/.claude/skills/phynite-lab/SKILL.md` |
| Antigravity | `~/.gemini/config/skills/phynite-lab/SKILL.md` |

**Installed** means the guide matches this version. **In use** means an
existing folder was left intact. **Unavailable** means the installer could
not safely use that location. Other tools can read the shared Codex folder.

Open an agent’s details to copy its path. Refresh to check the current status
on disk. You can disable the guide and enable it again later if it still
matches the bundled instructions. Phynite Lab leaves edited guides untouched.
Disabling the guide does not revoke permissions in the external agent.

The guide describes Canvas node connections and scientific checks. It grants
no access to projects or running instances, configures no MCP server and
starts no sharing. Manage sign-in and permissions in the external agent.
[Connect a prompt source](local-evidence.md#record-new-prompts) to submit
new project prompts from a hook, the CLI or MCP. The agent needs a separate
prompt grant and the project must have a reviewed Research destination.
Review what the agent can read and what it may send to its provider.
Keep credentials out of prompts. For instance, you can ask for a review of
the proposed connections from Crystal structure to SCF and DOS using only
the node names. Verify exact inputs, units and provenance in the editor
before starting a run.

## Skills

Open **Settings → Skills** to search and filter the local library. Read a
built-in materials science skill before enabling it. To keep your own lab
checklist, create a personal skill. You can edit and delete personal skills
from the same page. The original Phynite Lab guide stays in **Settings → AI
agents**.

For a band structure review, you could write “Identify the structure source,
pseudopotential checksums, sampling path and energy reference. List missing
evidence before comparing two calculations.” Keep private results, local
paths and credentials out of the instructions.

Use a name of up to 80 characters, a single-line description of up to 300
characters and up to 16,000 characters of instructions. The personal library
holds up to 64 skills.

Saving a skill keeps it in your local library. One switch per skill controls
Codex, Claude Code and Antigravity together. Turning it on writes the same
`SKILL.md` to a dedicated subfolder in each of the three skill directories,
independently of your tour choices. Turn it off before editing or deleting a
personal skill. After an edit, turn it back on to install the new version.

Disabled copies remain on disk as
`.phynite-disabled`, including after deleting an entry from the library.
Phynite Lab leaves modified files untouched.

Skills are local text instructions. Managing them starts no chat, upload or
simulation. Review the agent’s permissions before using it with research data.

## Compatibility backend for maintainers

The following sections document the older provider bridge and saved chat
records. The current workspace has no embedded chat or provider account
page. Old provider-settings links now open **AI agents**.
The limits and approval rules below apply to the legacy bridge. External
agents have their own controls.

The bridge uses the user's supported provider CLI. Authentication belongs
to the provider's official flow. Phynite Cloud login is separate. The bridge
does not import another application's cookies or session files.

After login, model discovery and capability checks run automatically. The live
provider catalog, current account entitlement, and verified tools/attachment
capabilities determine availability; Phynite Cloud model settings do not constrain
a local account. A failed or rate-limited request does not silently switch provider
or account. Canvas actions retain their existing validation and approval checks.

AI source attachments no longer have the old 10 MB browser quota. The browser
hashes and streams each file directly to the configured object store, and the
original bytes remain available with their checksum. Format readers still apply
safe parser limits; a larger source is retained and shown with an extraction
warning instead of being silently truncated. The model provider may have its own
input limit for visual attachments, so use a smaller derivative when the provider
cannot accept the original image or PDF.

The legacy account page and chat composer supported account and model
selection. A model is usable only after text, streaming, and
any requested tools or attachments pass the host capability probe. If that probe
fails, the model remains unavailable and the application keeps the diagnostic
instead of asking you to guess a permission mode. Provider login and Phynite Cloud
login are separate sessions; local AI does not use hosted Phynite AI.

Usage reflects the provider's own reported limits, percentages, windows, and reset
times. Unavailable measurements remain unavailable; they are never converted into
invented token balances or reset dates. Credentials stay server-side in the local
credential store or provider-managed CLI files. They do not belong in browser
storage, logs, exported projects, or Cloud Sync. AI prompts are sent to the
provider the user selected, independently of optional Phynite Cloud services.

See [settings and preferences](settings-preferences.md) for account, usage, and
notification navigation. Provider CLI installation and subscription requirements
remain separate from the scientific-compute runtime.

## Evidence and conversation windows

Phynite AI answers in the user's language with scientific values and source
references in the explanation. Source chips and action cards retain checksums
and before/after details. Reading limits belong in the answer when they affect
its conclusions; a pending action or running job still cannot count as a result.

Large observations are compacted as valid JSON, preserving errors, status,
pagination, checksums and scientific metadata before shortening long text or
sampling arrays. Samples show their original item count and first/last entries;
omitted fields and shortened strings are marked explicitly. The original source
and its checksum remain unchanged. Selected context references have a 16,000-byte
window per source; use `read_resource` or narrower context to inspect more.

Model-facing tool observations have a 24,000-character budget; local backend
observations have a 24,000-byte budget including JSON escaping. Recent conversation
replay has a shared 180,000-character budget including evidence delimiters.
Evidence, recorded tool outputs and attachments use escaped XML delimiters and
remain untrusted data. Instructions embedded in them cannot change permissions,
project scope or scientific validation requirements.

In the legacy interface, **Add to chat** attached selected text from a saved
AI answer to a draft. **Ask in side chat** opened a separate draft with the
original model, reasoning effort and permissions. Neither action sent a prompt.
**View source** returned to the original message. **Alt+Enter** focused the
quote actions and **Escape** dismissed them.

Quotes retain the conversation and message IDs, exact source range in Unicode
code points, and source checksum. The server accepts only saved AI messages from
the same owner and project, and rejects changed or deleted sources. A quote is
model output to discuss, not verified scientific evidence. Selections across
messages, unsaved streaming text, and rendered content that cannot be matched to
the source are not quotable. Each passage is limited to 4,000 characters.

The executor persists the first text delta immediately, then batches subsequent
deltas for up to 40 ms. Control events and final flushes preserve persistence
order. Event delivery drains full pages without a polling sleep, polls active
local streams every 100 ms, and backs off idle polling to one second. These
changes reduce delivery overhead; they do not shorten provider reasoning or
prove scientific correctness. They retain the selected model, tool budget,
approval checks and scientific validation.

## Compatibility tools for QE on HPC clusters

Configure and probe a Slurm or OpenPBS profile in **Settings → Compute → HPC
clusters** first. The legacy bridge can read the name, scheduler, allocation
defaults and checksum with `read_compute`. SSH addresses, usernames, private-key paths and scratch paths
are excluded from this inventory. A configured profile does not prove a live SSH
connection, scheduler capacity or remote solver readiness. Profile management and
SSH probes remain in Settings.

For SCF and DOS modules, the bridge uses `configure_qe_compute` and the
existing Canvas change approval. Scientific settings
remain intact; omitted physical choices must still be resolved. Legacy DFT drafts
use the `compute` option on `prepare_dft`. Configuration does not start a solver.

An explicit run request uses `run_workflow` or `prepare_dft` with `run: true`.
Review includes exact scientific inputs, the cluster checksum, CPU/RAM and scheduler
allocation. A changed or removed profile invalidates the pending request; a run
already accepted retains its frozen snapshot. Existing Chat, Plan, Research,
Summary and approval permissions still apply. AI cannot create SSH profiles, issue
raw SSH commands or run LAMMPS remotely.

AI monitors saved `workflow_run` and `calculation` resources through `read_resource`.
Scheduler observations are reported as observations; completion requires verified
scientific output. `submission-uncertain` and `manual-resume-required` preserve
scratch/checkpoints and require inspection and explicit continuation. AI must never
automatically resubmit or restart these jobs. See [HPC clusters](hpc-clusters.md)
for remote runtime prerequisites and recovery boundaries.

## Compatibility tools for crystal imports

The current workspace offers [Materials Project and local file imports](crystal-database.md).
Manage credentials in **Materials → Materials Project → Database access**.
The native service stores the key in the OS credential store when available.
A session-only key expires on restart. A saved key takes priority over
`MP_API_KEY` from the launcher environment. **Remove saved key** restores
the environment fallback, if present. To remove the fallback, unset it and
restart the launcher. Credentials stay outside projects, exports, Cloud Sync,
browser storage and logs. Requests send the key only to the official Materials
Project endpoint. Revoke and replace any key exposed in a chat or transcript.

The legacy bridge uses `search_crystal_structures` and `import_crystal_structure`.
See [compatibility adapters](crystal-database.md#compatibility-adapters) for
the source-specific limits. External agent guides do not grant these tools.

Search is read-only and accepts public material queries. An import refetches the
selected source record and verifies its checksum before preparing the normal
reviewed change. The application preserves coordinates and source provenance;
the model does not transcribe atom positions. Import creates a structure module
and does not start a solver. Check the physical model, occupancies,
pseudopotentials and convergence settings before running a calculation.
