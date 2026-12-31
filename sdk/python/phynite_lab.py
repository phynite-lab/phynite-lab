"""Scoped local evidence reads and separate public literature lookup."""
from __future__ import annotations

import json
import os
import subprocess
from pathlib import Path


class EvidenceError(RuntimeError):
    """The local CLI rejected the request or the grant is no longer valid."""


def _invoke(executable, args, *, agent=None, credential=None, public_request=None, local_request=None):
    public = public_request is not None
    env = {key: os.environ[key] for key in ("HOME", "PATH") if key in os.environ}
    if not public:
        env.update(PHYNITE_AGENT=agent, PHYNITE_GRANT_FILE=credential)
    try:
        body = public_request if public else local_request
        payload = json.dumps(body, ensure_ascii=False, allow_nan=False).encode() if body is not None else None
        result = subprocess.run(
            [executable, *args], env=env, capture_output=True, input=payload,
            stdin=None if payload else subprocess.DEVNULL, timeout=20 if public else 10, check=False,
        )
    except (OSError, ValueError, subprocess.TimeoutExpired) as exc:
        raise EvidenceError("Could not run the local Phynite CLI.") from exc
    if result.returncode:
        if public:
            raise EvidenceError("No public source verified. Check the query or retry later.")
        raise EvidenceError("Local query denied. Check the agent, grant and requested ID.")
    try:
        value = json.loads(result.stdout)
        if not isinstance(value, dict):
            raise ValueError
        return value
    except ValueError as exc:
        raise EvidenceError("Unexpected response from the local Phynite CLI.") from exc


def lookup_public_literature(query: str, *, graph: bool = False, excerpts: bool = False,
                             limit: int | None = None, sort: str | None = None,
                             year_from: int | None = None, year_to: int | None = None,
                             executable: str = "phynite-lab") -> dict:
    """Send only public terms or one identifier to public sources. Never include private project context."""
    options = {"limit": limit, "sort": sort, "yearFrom": year_from, "yearTo": year_to}
    request = {"query": query, "graph": graph, "excerpts": excerpts,
               **{key: value for key, value in options.items() if value is not None}}
    return _invoke(executable, ["literature", "--public"], public_request=request)


class EvidenceClient:
    """Use a private grant file. Live reads require the granting desktop session."""

    def __init__(self, agent: str, credential: str | Path, *, executable: str = "phynite-lab"):
        self._agent = agent
        self._credential = str(Path(credential).absolute())
        self._executable = executable

    def _query(self, *args: str) -> dict:
        return _invoke(self._executable, [*args, "--json"], agent=self._agent, credential=self._credential)

    def paper_excerpts(self) -> dict:
        """Read the untrusted excerpts explicitly selected for this session in Labbook."""
        return self._query("papers", "excerpts")

    def projects_list(self) -> dict:
        return self._query("projects", "list")

    def runs_list(self, project: str, *, require_live: bool = False) -> dict:
        """Read this grant's run metadata, optionally rejecting exported snapshots."""
        result = self._query("runs", "list", "--project", project)
        if require_live and result.get("live") is not True:
            raise EvidenceError("Live run history requires a desktop session grant.")
        return result

    def runs_triage(self, project: str) -> dict:
        """Group live workflow and solver states and review recent failed records."""
        return self._query("runs", "triage", "--project", project)

    def study_propose(self, spec: dict, request_id: str) -> dict:
        """Persist a draft. Approval and resume are available only in the desktop app."""
        return _invoke(self._executable, ["studies", "propose"], agent=self._agent, credential=self._credential,
                       local_request={"spec": spec, "requestId": request_id})

    def study_validate(self, spec: dict) -> dict:
        return _invoke(self._executable, ["studies", "validate"], agent=self._agent, credential=self._credential,
                       local_request={"spec": spec})

    def study_status(self, study: str) -> dict:
        return self._query("studies", "status", "--id", study)

    def study_results(self, study: str) -> dict:
        return self._query("studies", "results", "--id", study)

    def study_pause(self, study: str) -> dict:
        return self._query("studies", "pause", "--id", study)

    def study_stop(self, study: str) -> dict:
        return self._query("studies", "stop", "--id", study)

    def studies_compare(self, study: str) -> dict:
        return self._query("studies", "compare", "--study", study)

    def studies_assess(self, study: str) -> dict:
        """Check the exported baseline and tolerance. Never launch a calculation."""
        return self._query("studies", "assess", "--study", study)

    def diagnostics(self, run: str) -> dict:
        return self._query("diagnostics", "--run", run)
