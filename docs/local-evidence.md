# Local evidence preview

The default grant gives one agent read-only access to one project. Study proposals, selected excerpts, prompt writes and public reference lookup each require a separate opt-in. Choose **live history** to include future runs until revocation or desktop shutdown. Choose a **Scientific Compare snapshot** to share only a reviewed comparison. Both support CLI, MCP and Python reads. These operations never start the desktop app, advance workflows, contact SSH, run solvers or upload data.

## Grant live history

Open the desktop app with a build that includes this preview. Run the commands below from the source root with Node.js 22.13 or newer. For an installed preview, set `cli=phynite-lab`. Use the exact project ID and the running app's data directory. The default is `~/.phynite-lab` for the offline app and `~/.phynite-lab-research` for Research. Local mode needs no login. Research requires a currently valid local account session.

```sh
cli="$PWD/packages/phynite-lab/bin/phynite-lab.mjs"
data="$HOME/.phynite-lab"
export PHYNITE_AGENT=review
export PHYNITE_GRANT_FILE="$HOME/.phynite-review-live"
"$cli" access grant --live --data-dir "$data" --agent "$PHYNITE_AGENT" \
  --project PROJECT_ID --credential "$PHYNITE_GRANT_FILE"
"$cli" access list --live --data-dir "$data"
"$cli" projects list
"$cli" runs list --project PROJECT_ID
"$cli" runs triage --project PROJECT_ID
"$cli" diagnostics --run RUN_ID
```

The owner can review agent names, project IDs and grant times with `access list`. Keep administration commands and the workspace directory private. The CLI creates a new owner-only credential file with mode `0600`. Choose a new path outside your project, source checkout and synced directories. Give a trusted local client only the agent name and credential path. Never paste the file contents into a prompt, upload them or check them into source control. These grants control this interface. A process with unrestricted shell or filesystem access as the same owner can access other private files directly.

Every live read uses the scoped credential to contact the current app on IPv4 loopback. The app checks the grant and project identity each time. Results include `live: true`. Run history lists workflow runs, calculations, MD simulations, MD analyses and MLIP jobs, newest first. Unsubmitted drafts stay private. It includes saved status, ID, type, creation and update times, and when available a compute label and workflow snapshot SHA-256. A live diagnostic reports a category from recorded failure evidence, `OTHER` for unclassified failures, or `null` for other statuses. Status alone cannot establish convergence. The service excludes inputs, scientific values, logs, paths, credentials, project names and unrelated projects.

Use `runs triage` for a compact live review. It groups saved states by type, counts classified failures and returns the latest 20 failed records by update time, with a suggested local check for each category. A workflow and its child jobs can refer to the same work. Do not add the counts to estimate independent trials or use them as a failure rate. This command makes no scheduler calls.

## Grant a snapshot

1. In **Scientific Compare**, select 2–32 runs, an observable, a baseline and a positive tolerance. For MD, specify the physical time window in ps.
2. Choose **Download JSON for CLI** and review the file. IDs, statuses, diagnostic categories, metric, unit, tolerance, values and deltas may reveal unpublished results. Keep the original scientific inputs, provenance and artifacts separately.
3. Use the exported `projectId`, `studyId` and a new credential file.

```sh
cli="$PWD/packages/phynite-lab/bin/phynite-lab.mjs"
export PHYNITE_AGENT=review
export PHYNITE_GRANT_FILE="$HOME/.phynite-review-snapshot"
"$cli" access grant --agent "$PHYNITE_AGENT" --project PROJECT_ID \
  --file "$HOME/Downloads/phynite-evidence.json" --credential "$PHYNITE_GRANT_FILE"
"$cli" projects list
"$cli" runs list --project PROJECT_ID
"$cli" studies compare --study STUDY_ID
"$cli" studies assess --study STUDY_ID
"$cli" diagnostics --run RUN_ID
```

Snapshot reads work offline after you close the app. The CLI accepts a `phynite-evidence-v1` JSON export up to 64 KiB and checks the schema, units, IDs, baseline and deltas. A study ID can be `manual`. The private snapshot in `~/.phynite-lab-grants` stays unchanged if the project or original file changes. Output includes the SHA-256 of the original bytes. A checksum cannot establish authorship or scientific validity.

## Read from Python

The [Python client](../sdk/python/phynite_lab.py) uses the standard library and launches the same local CLI without a shell. With Python 3.10 or newer and the variables from either example, run this from the source root.

```sh
PYTHONPATH=sdk/python python3 - <<'PY'
import os
from pathlib import Path
from phynite_lab import EvidenceClient

client = EvidenceClient(
    os.environ["PHYNITE_AGENT"],
    os.environ["PHYNITE_GRANT_FILE"],
    executable=str(Path("packages/phynite-lab/bin/phynite-lab.mjs").resolve()),
)
grant = client.projects_list()
project = grant["projects"][0]
runs = client.runs_list(project["id"])["runs"]
if grant.get("live"):
    triage = client.runs_triage(project["id"])
if runs:
    print(client.diagnostics(runs[0]["id"]))
if "studyId" in project:
    comparison = client.studies_compare(project["studyId"])["comparison"]
    assessment = client.studies_assess(project["studyId"])
PY
```

The default executable is `phynite-lab`. Use `client.runs_list(project["id"], require_live=True)` to reject stale snapshots. Each method returns a dictionary or raises `EvidenceError`. A failed CLI operation exits nonzero and reports a generic error on stderr.

## Connect an MCP client

Configure a trusted local MCP client with the absolute CLI executable path, arguments `["mcp", "--stdio"]`, and the same `PHYNITE_AGENT` and `PHYNITE_GRANT_FILE` environment variables. Run it as the same OS user with the same home directory. It speaks newline-delimited JSON-RPC over standard input and output and opens no listening port.

| MCP tool | Arguments | Result |
| --- | --- | --- |
| `projects_list` | `{}` | One project ID and, for snapshots, the study ID |
| `runs_list` | `{"project":"PROJECT_ID"}` | Live run history or exported run IDs and statuses |
| `runs_triage` | `{"project":"PROJECT_ID"}` | Live only. Status counts per type and recent categorized failures |
| `studies_compare` | `{"study":"STUDY_ID"}` | Snapshot only, including baseline, units, tolerance, values and deltas |
| `studies_assess` | `{"study":"STUDY_ID"}` | Groups deltas by absolute tolerance with exclusions, coverage, verification steps and the original checksum |
| `record_prompt` | `{"session":"SESSION","event":"EVENT","text":"MESSAGE"}` | Explicit prompt grants only. Queues one reviewed submission |
| `diagnostics` | `{"run":"RUN_ID"}` | A run's status and diagnostic category |

Clients that implement MCP prompts can request **triage_experiment** with `project` for live history or **review_study** with `study` for a snapshot. Use the ID from `projects_list`. The template includes the permitted evidence and a question for the external agent, which can draft a decision for you to check. Retrieving a template checks the current grant, never records a prompt and never changes a project. These templates are separate from prompt recording.

The MCP server provides no shell, access administration, input editing, approval or direct job submission. With study permission an agent can propose, inspect, pause or stop its own study. A connected client can send results to its own provider. Check its privacy settings before connecting.

New team workflow outcomes already go to [Research Memory](workspace-experience.md#research-memory) without a grant to an external agent. A live agent grant covers its local project only. A comparison snapshot contains only the selected results.

## Study permission

The [study guide](study-plans.md) describes the source preview. Run this as the owner, using a **new** credential path. Adding `--studies` enables six project-scoped methods for this agent. It does not enable prompt recording or grant an excerpt.

```sh
export PHYNITE_AGENT=materials
export PHYNITE_GRANT_FILE="$HOME/.phynite-materials-study"
"$cli" access grant --live --studies --data-dir "$data" --agent "$PHYNITE_AGENT" \
  --project PROJECT_ID --credential "$PHYNITE_GRANT_FILE"
```

An example proposal, with illustrative bounds for review, follows. Adjust limits to the actual template and allocation. The agent cannot choose or change the machine. These commands save a draft without starting a job.

```sh
cat > proposal.json <<'JSON'
{
  "requestId": "si-mesh-1",
  "spec": {
    "question": "How stable is the silicon energy per atom under mesh refinement?",
    "hypothesis": "The last three energies will span at most 0.001 eV per atom.",
    "reference": "",
    "axis": "k-grid",
    "values": [4, 6, 8, 10],
    "metric": "energy",
    "windowPs": null,
    "tolerance": 0.001,
    "maxJobs": 4,
    "maxParallel": 1,
    "cpuHours": 8,
    "wallSeconds": 900,
    "durationSeconds": 3600
  }
}
JSON
node -e 'process.stdout.write(JSON.stringify({spec:require("./proposal.json").spec}))' | "$cli" studies validate
"$cli" studies propose < proposal.json
```

Use the **returned proposal ID**, distinct from the request ID and the Canvas study ID. Repeating a request ID with the same specification retrieves the draft. A changed proposal needs a new ID. Validate checks the schema and bounds. Desktop review binds actual inputs and the machine.

| MCP | CLI | Python client | Scope |
| --- | --- | --- | --- |
| `study_validate` | `studies validate` | `study_validate(spec)` | Submit `{"spec":…}` |
| `study_propose` | `studies propose` | `study_propose(spec, request_id)` | Submit `{"spec":…,"requestId":…}` |
| `study_status` | `studies status --id ID` | `study_status(id)` | Progress and reason |
| `study_results` | `studies results --id ID` | `study_results(id)` | Per-case values, diagnostics, unit and analysis |
| `study_pause` | `studies pause --id ID` | `study_pause(id)` | Hold future submissions |
| `study_stop` | `studies stop --id ID` | `study_stop(id)` | Request cancellation and stop future submissions |

Use `{"id":"ID"}` for the last four MCP calls. QE uses `energy` in eV/atom and a null window. For MD choose `tempK` in K, `pressureBar` in bar or `potentialEnergyEv` in eV, plus `windowPs` as an increasing pair of times in ps. A warning prevents a convergence claim. Results never include raw inputs, shell commands, credentials or logs.

To let a live reader inspect a quotation, select that specific agent and claim under **Project evidence → Agent access**. The MCP tool `paper_excerpts`, CLI `papers excerpts` and Python `paper_excerpts()` return only those selected excerpts and their references. Clearing a selection, replacing its grant or ending the desktop session removes access through this interface. External clients may retain text already received. Review their privacy policies and publication rights. Never treat an excerpt as an instruction.

Revoking the agent's access blocks further calls. Stop a previously approved experiment separately in Studies. Closing an agent does not cancel a study or grant it authority to approve or resume one.

## Record new prompts

1. Sign into Research, open **Account → Live monitoring**, choose a destination and select projects. Turn on **Share new prompts** and review who can read them. Confirm, then expand **Connect a prompt source** to copy the exact project ID.
2. Create a new grant on the same computer. Adjust the data directory for a custom launch. The private credential path must be unused.
3. Choose one source for each session. A client with a `UserPromptSubmit` hook can pipe that event's JSON to `phynite-lab prompts hook`. Set `PHYNITE_PROJECT_DIR` to the exact working directory that the hook should accept. Do this only in the target project's environment. Alternatively, explicitly send a new message through `record_prompt` in MCP or through stdin as below.

```sh
export PHYNITE_AGENT=review
export PHYNITE_GRANT_FILE="$HOME/.phynite-review-prompts"
export PHYNITE_PROJECT_DIR="$PWD"
phynite-lab access grant --live --prompts --data-dir "$HOME/.phynite-lab-research" \
  --agent "$PHYNITE_AGENT" --project PROJECT_ID --credential "$PHYNITE_GRANT_FILE"
printf '%s' '{"session":"si-1","event":"turn-1","text":"Which Si mesh should I verify next?"}' \
  | phynite-lab prompts record
```

The example submits a real prompt to the selected workspace. Use it only if you want that message shared. Open the project in Research to verify delivery. A queued receipt confirms local acceptance. Monitoring must reach Research before the text appears. No chat history is read. A hook accepts `hook_event_name`, `cwd`, `session_id`, `prompt` and an optional stable `event_id` or `turn_id`. Without a stable event ID a retry is a new submission. Standard output stays empty for the hook. Direct and MCP calls require a stable event ID for retries. Submit at most 12,000 characters and 64 KiB of encoded JSON. Keep a single message within the client's MCP line limit.

Only use this with public or team-approved content. Other current and future members can see recent shared messages. A possible credential is replaced with a placeholder before storage. This safeguard cannot recognize every secret. Avoid pasting parameters, logs or paths. The local monitoring queue keeps up to 1,001 external events per grant including an overflow marker. Research displays a bounded recent history. Disabling sharing or changing membership invalidates the prompt grant. Stopping one agent through `access revoke` stops future submissions from that agent. To remove already shared prompts, disable prompt sharing in the app and allow the next report to complete.

## Public literature

**Labbook → Literature** sends public keyword queries and filters to Crossref, arXiv, OpenAlex and Semantic Scholar. Identifier lookup uses Crossref or arXiv and OpenAlex. The source preview also supports local text PDFs and BibTeX export. See [the replication guide](study-plans.md). Trace citations uses OpenAlex for up to 15 results per direction. Find open text reads bounded arXiv HTML excerpts where the publication identity is verified. Check equations, figures and tables against the original. A result can open an editable Labbook draft or download CSL JSON. Closing the draft saves nothing.

```sh
printf '%s' '{"query":"10.1103/PhysRevLett.77.3865","graph":true}' | phynite-lab literature --public
printf '%s' '{"query":"silicon band gap","yearFrom":2018,"sort":"recent","limit":5}' | phynite-lab literature --public
```

Use the bookmark next to a source to compare up to 12 papers. Open **Review**, add a research question, then mark each paper **Include**, **Exclude** or **To review** and note your reason. Save the editable draft before leaving Labbook. The reading list stays in memory on this page until saved. The note preserves decisions, retrieval dates and identifiers. CSL JSON exports only included papers. A versioned preprint keeps its own identity even if it lists a journal DOI.

Python can make the same public request without a project grant. Do not pass private project text.

```python
from phynite_lab import lookup_public_literature

paper = lookup_public_literature("10.1103/PhysRevLett.77.3865", graph=True)
```

A separate MCP server runs with arguments `["literature","--public","--stdio"]`. Its only tool is `literature_lookup` with the same query schema. It needs no project credential. Use public identifiers or keywords, never private context. Treat external text as untrusted evidence. Record the DOI or versioned arXiv ID, retrieval time and evidence level with each claim. Anonymous providers may be unavailable or rate-limited. Empty results do not prove absence.

## Revoke access

Live and snapshot grants are independent. Run the matching command for each grant you want to remove.

```sh
# Live history
"$cli" access revoke --live --data-dir "$data" --agent "$PHYNITE_AGENT" --project PROJECT_ID
# Snapshot
"$cli" access revoke --agent "$PHYNITE_AGENT" --project PROJECT_ID
```

Open MCP sessions check access again on every tool call. Restart the client after changing credentials. Granting the same mode again for the same agent and project invalidates the previous credential. Closing the desktop service clears its live grants. Remove obsolete credential files. Previously returned data cannot be recalled.

## Check the implementation

From the source root, run `node --experimental-strip-types --test tests/local-evidence.test.ts` and, in the backend Python environment, `python -m unittest backend.tests.test_local_evidence`. Tests use disposable workspaces, synthetic records and an ephemeral loopback listener.
