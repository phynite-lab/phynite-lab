# Local evidence preview

The CLI, Python client and MCP server read a single **Scientific Compare** export authorized for one agent and one project. Each operation returns JSON. They work offline, without starting the desktop app, connecting to SSH, reading the project database, running a solver or uploading anything. The export is a snapshot. Later changes to the project or downloaded file do not update it.

## Grant a snapshot

1. In **Scientific Compare**, select 2–32 runs in one project. Choose an observable, a baseline and a positive tolerance. For MD, specify the physical time window in ps.
2. Review the results and select **Download JSON for CLI**. Inspect the file before authorizing it. It contains project, study and run IDs, statuses, diagnostic categories, metric, unit, tolerance, values and deltas. These can reveal unpublished results. Keep the original scientific inputs, provenance and artifacts separately.
3. Run the following commands on your computer. Replace `PROJECT_ID` with the exact exported `projectId`. Use a new private credential file outside the repository and any synced directory. The example uses the source checkout with Node.js 22.13 or newer. For a launcher containing the preview, substitute `phynite-lab` for `"$cli"`.

```sh
cli="$PWD/packages/phynite-lab/bin/phynite-lab.mjs"
export PHYNITE_AGENT=review
export PHYNITE_GRANT_FILE="$HOME/.phynite-review-grant"
"$cli" access grant --agent "$PHYNITE_AGENT" --project PROJECT_ID \
  --file "$HOME/Downloads/phynite-evidence.json" --credential "$PHYNITE_GRANT_FILE"
"$cli" projects list
"$cli" runs list --project PROJECT_ID
"$cli" studies compare --study STUDY_ID
"$cli" diagnostics --run RUN_ID
```

The CLI accepts only a `phynite-evidence-v1` JSON export up to 64 KiB. It checks the exact schema, units, IDs, baseline and deltas. A study ID can be `manual`. Output includes the SHA-256 of the original bytes so you can identify the export. A checksum cannot establish who made the file or validate a scientific claim. A failed operation returns a nonzero exit code and an error on stderr.

The grant stores a private snapshot in `~/.phynite-lab-grants` and creates an owner-only credential file with mode `0600`. The credential contains a secret. Never print it, include it in source control or send it to a model. Give the local client only the agent name and the path to the file. These checks scope this interface. An agent that already has unrestricted filesystem or shell access as the owner may have other ways to read files. Use separate OS permissions for stronger isolation.

## Read from Python

The [Python client](../sdk/python/phynite_lab.py) uses only the standard library and launches the same local CLI without a shell. With Python 3.10 or newer and the variables set above, run this from the source root.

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
project = client.projects_list()["projects"][0]
runs = client.runs_list(project["id"])["runs"]
comparison = client.studies_compare(project["studyId"])["comparison"]
diagnostic = client.diagnostics(runs[0]["id"])
PY
```

The default executable is `phynite-lab`. Each method returns a dictionary and raises `EvidenceError` on failure.

## Connect an MCP client

Configure a trusted local MCP client with the absolute CLI executable path, arguments `["mcp", "--stdio"]`, and the same `PHYNITE_AGENT` and `PHYNITE_GRANT_FILE` environment variables. The process uses the same OS user and home directory as the grant. It speaks newline-delimited JSON-RPC over stdin and stdout and opens no listening port.

| MCP tool | Arguments | Result |
| --- | --- | --- |
| `projects_list` | `{}` | The granted project and study IDs |
| `runs_list` | `{"project":"PROJECT_ID"}` | Exported run IDs and statuses |
| `studies_compare` | `{"study":"STUDY_ID"}` | The comparison with units, tolerance, values and deltas |
| `diagnostics` | `{"run":"RUN_ID"}` | A run's status and diagnostic category |

The server exposes no filesystem paths, raw logs, access administration, job submission or project editing tools. Treat suggestions from a connected client as proposals for human review. A client can send tool results to its own provider. Check its privacy settings before connecting.

## Revoke access

```sh
"$cli" access revoke --agent "$PHYNITE_AGENT" --project PROJECT_ID
```

Revocation removes the local grant. Open MCP sessions check it again on every tool call. Previously returned data cannot be recalled. Remove obsolete credential files from your own computer. Granting again for the same agent and project replaces the snapshot and invalidates the previous credential. Use a new credential path each time.

## Check the implementation

Run `node --experimental-strip-types --test tests/local-evidence.test.ts` from the source root. The tests use temporary directories and generated protocol fixtures. They cover CLI and SDK reads, permission checks, redaction, tamper detection and revocation during an MCP session.
