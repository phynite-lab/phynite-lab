# Local evidence preview

Grant one agent read-only access to one project. Choose **live history** to include future runs until revocation or desktop shutdown. Choose a **Scientific Compare snapshot** to share only a reviewed comparison. Both support CLI, MCP and Python reads. These operations never start the desktop app, advance workflows, contact SSH, run solvers or upload data.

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
"$cli" diagnostics --run RUN_ID
```

The owner can review agent names, project IDs and grant times with `access list`. Keep administration commands and the workspace directory private. The CLI creates a new owner-only credential file with mode `0600`. Choose a new path outside your project, source checkout and synced directories. Give a trusted local client only the agent name and credential path. Never paste the file contents into a prompt, upload them or check them into source control. These grants control this interface. A process with unrestricted shell or filesystem access as the same owner can access other private files directly.

Every live read uses the scoped credential to contact the current app on IPv4 loopback. The app checks the grant and project identity each time. Results include `live: true`. Run history lists workflow runs, calculations, MD simulations, MD analyses and MLIP jobs, newest first. Unsubmitted drafts stay private. It includes saved status, ID, type, creation and update times, and when available a compute label and workflow snapshot SHA-256. A live diagnostic reports a category from recorded failure evidence, `OTHER` for unclassified failures, or `null` for other statuses. Status alone cannot establish convergence. The service excludes inputs, scientific values, logs, paths, credentials, project names and unrelated projects.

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
if runs:
    print(client.diagnostics(runs[0]["id"]))
if "studyId" in project:
    comparison = client.studies_compare(project["studyId"])["comparison"]
PY
```

The default executable is `phynite-lab`. Use `client.runs_list(project["id"], require_live=True)` to reject stale snapshots. Each method returns a dictionary or raises `EvidenceError`. A failed CLI operation exits nonzero and reports a generic error on stderr.

## Connect an MCP client

Configure a trusted local MCP client with the absolute CLI executable path, arguments `["mcp", "--stdio"]`, and the same `PHYNITE_AGENT` and `PHYNITE_GRANT_FILE` environment variables. Run it as the same OS user with the same home directory. It speaks newline-delimited JSON-RPC over standard input and output and opens no listening port.

| MCP tool | Arguments | Result |
| --- | --- | --- |
| `projects_list` | `{}` | One project ID and, for snapshots, the study ID |
| `runs_list` | `{"project":"PROJECT_ID"}` | Live run history or exported run IDs and statuses |
| `studies_compare` | `{"study":"STUDY_ID"}` | Snapshot only, including baseline, units, tolerance, values and deltas |
| `diagnostics` | `{"run":"RUN_ID"}` | A run's status and diagnostic category |

The MCP server provides no access administration, job submission or editing tools. A connected client can send results to its own provider. Check its privacy settings before connecting.

## Revoke access

Live and snapshot grants are independent. Run the matching command for each grant you want to remove.

```sh
# Live history
"$cli" access revoke --live --data-dir "$data" --agent "$PHYNITE_AGENT" --project PROJECT_ID
# Snapshot
"$cli" access revoke --agent "$PHYNITE_AGENT" --project PROJECT_ID
```

Open MCP sessions check access again on every tool call. Granting the same mode again for the same agent and project invalidates the previous credential. Closing the desktop service clears its live grants. Remove obsolete credential files. Previously returned data cannot be recalled.

## Check the implementation

From the source root, run `node --experimental-strip-types --test tests/local-evidence.test.ts` and, in the backend Python environment, `python -m unittest backend.tests.test_local_evidence`. Tests use disposable workspaces, synthetic records and an ephemeral loopback listener.
