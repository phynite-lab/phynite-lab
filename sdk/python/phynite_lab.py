"""Read-only Python client for a granted Phynite Scientific Compare export."""
from __future__ import annotations

import json
import os
import subprocess
from pathlib import Path


class EvidenceError(RuntimeError):
    """The local CLI rejected the request or the grant is no longer valid."""


class EvidenceClient:
    """Use an explicit agent credential. No workspace session or HTTP server is needed."""

    def __init__(self, agent: str, credential: str | Path, *, executable: str = "phynite-lab"):
        self._agent = agent
        self._credential = str(Path(credential).absolute())
        self._executable = executable

    def _query(self, *args: str) -> dict:
        env = {key: os.environ[key] for key in ("HOME", "PATH") if key in os.environ}
        env.update(PHYNITE_AGENT=self._agent, PHYNITE_GRANT_FILE=self._credential)
        try:
            result = subprocess.run(
                [self._executable, *args, "--json"], env=env, capture_output=True,
                text=True, stdin=subprocess.DEVNULL, timeout=10, check=False,
            )
        except (OSError, ValueError, subprocess.TimeoutExpired) as exc:
            raise EvidenceError("Could not run the local Phynite CLI.") from exc
        if result.returncode:
            raise EvidenceError("Local query denied. Check the agent, grant and requested ID.")
        try:
            value = json.loads(result.stdout)
            if not isinstance(value, dict):
                raise ValueError
            return value
        except ValueError as exc:
            raise EvidenceError("Unexpected response from the local Phynite CLI.") from exc

    def projects_list(self) -> dict:
        return self._query("projects", "list")

    def runs_list(self, project: str) -> dict:
        return self._query("runs", "list", "--project", project)

    def studies_compare(self, study: str) -> dict:
        return self._query("studies", "compare", "--study", study)

    def diagnostics(self, run: str) -> dict:
        return self._query("diagnostics", "--run", run)
