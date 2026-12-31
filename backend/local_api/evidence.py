"""Session-only, native client access to one project's local run metadata."""
from __future__ import annotations

import hashlib
import hmac
import json
import re
import threading
from dataclasses import dataclass, field
from datetime import datetime

from backend.local_api.domain.api import project_run_summary
from backend.local_api.domain.failure_digest import classify_scientific_failure
from backend.local_api.domain.phynite_core import ApiError, ID_PATTERN, owner_partition, utc_now


KINDS = {'PROJECT_RUN', 'CALCULATION', 'MD_SIMULATION', 'MD_ANALYSIS', 'MLIP_JOB'}
STATES = {'completed', 'failed', 'blocked', 'cancelled', 'running', 'queued', 'pending', 'ready',
          'reused', 'cancel_requested', 'preparing', 'manual resume required', 'interrupted'}


def check(condition):
    if not condition:
        raise ApiError(403, 'Local evidence access denied.', 'EVIDENCE_DENIED')


def valid_id(value):
    return isinstance(value, str) and ID_PATTERN.fullmatch(value)


def timestamp(value):
    if not isinstance(value, str) or not re.fullmatch(r'[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9:]{8}(?:\.[0-9]{1,6})?Z', value):
        return None
    try:
        return datetime.fromisoformat(value[:-1] + '+00:00')
    except ValueError:
        return None


@dataclass(frozen=True)
class Grant:
    digest: str
    identity: tuple
    issued: str
    prompt_grant: str | None = None
    studies: bool = False
    excerpts: dict = field(default_factory=dict, compare=False, repr=False)


class EvidenceAccess:
    """Never call workflow loaders or job endpoints here. Some advance pending jobs."""

    def __init__(self, services, connections, session_token):
        self.services = services
        self.connections = connections
        # Keep even the native admin authorization distinct from a workspace bearer.
        self.admin = 'EvidenceAdmin ' + hmac.new(session_token.encode(), b'phynite-evidence-admin-v1', 'sha256').hexdigest()
        self.grants: dict[tuple[str, str], Grant] = {}
        self.lock = threading.Lock()

    def identity(self, project):
        connections = self.connections
        account = None
        if connections.monitor:
            # An evidence read must never refresh a login or contact the cloud.
            account = connections._research_owner
            check(account and connections.cloud and account == connections.cloud.account == connections.monitor.saved.get('account')
                  and not connections._stopping(account) and connections.cloud.current_research_user(account))
        owner = self.services.owner
        row = self.services.get_item(owner, 'PROJECT', project)
        check(row and row.get('ownerId') == owner and row.get('entityType') == 'PROJECT'
              and row.get('id') == project and row.get('createdAt') and row.get('status') != 'DELETING'
              and not any(row.get(key) for key in ('deleting', 'trashed', 'executionOnly')))
        return owner, account, row['createdAt']

    def request(self, method, path, raw, headers, query):
        prompt = path == '/__local/evidence/prompt'
        study = path == '/__local/evidence/study'
        check(method == 'POST' and not query and len(raw) <= (64 * 1024 if prompt or study else 1024)
              and headers.get('Content-Type') == 'application/json'
              and not any(key.lower() in {'origin', 'x-phynite-worker-token'} or key.lower().startswith('sec-fetch-')
                          for key in headers))
        auth = headers.get('Authorization', '')
        check(isinstance(auth, str) and auth.isascii())
        try:
            data = json.loads(raw)
        except (ValueError, RecursionError):
            raise ApiError(400, 'Invalid local request.', 'INVALID_REQUEST') from None
        check(isinstance(data, dict))
        if path == '/__local/evidence/access':
            check(hmac.compare_digest(self.admin, auth))
            return self.manage(data)
        check((prompt or study or path == '/__local/evidence/read') and re.fullmatch(r'Evidence [a-f0-9]{64}', auth))
        digest = hashlib.sha256(auth.removeprefix('Evidence ').encode()).hexdigest()
        scope = self.scope(data)
        with self.lock:
            grant = self.grants.get(scope)
        check(grant and hmac.compare_digest(grant.digest, digest) and grant.identity == self.identity(scope[1]))
        if data.get("action") == "paper_excerpts":
            check(path == "/__local/evidence/read" and set(data) == {"action", "agent", "project"})
            with self.lock:
                check(self.grants.get(scope) is grant and grant.identity == self.identity(scope[1]) and grant.excerpts)
                return {"projectId": scope[1], "excerpts": list(grant.excerpts.values()), "untrustedText": True}
        if study:
            check(grant.studies)
            with self.lock:
                check(self.grants.get(scope) is grant and grant.identity == self.identity(scope[1]))
                return self.studies.agent(scope[0], scope[1], data)
        if prompt:
            check(grant.prompt_grant and set(data) == {'agent', 'project', 'session', 'event', 'text'})
            for key in ('session', 'event'):
                check(isinstance(data[key], str) and re.fullmatch(r'[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}', data[key]))
            text = data['text']
            check(isinstance(text, str) and 0 < len(text) <= 12000 and text.strip()
                  and not re.search(r'[\x00-\x08\x0b\x0c\x0e-\x1f\x7f\ud800-\udfff]', text))
            with self.connections.lock, self.lock:
                check(self.grants.get(scope) is grant and grant.identity == self.identity(scope[1]))
                check(grant.prompt_grant == self.prompt_permission(scope[1]))
                return self.connections.monitor.record_prompt(grant.prompt_grant, scope[1], scope[0],
                                                              data['session'], data['event'], text)
        result = self.read(scope[1], data)
        # Revalidate scope and revocation before returning a potentially long read.
        check(grant.identity == self.identity(scope[1]))
        with self.lock:
            check(self.grants.get(scope) is grant)
        return result

    @staticmethod
    def scope(data):
        agent, project = data.get('agent'), data.get('project')
        check(isinstance(agent, str) and re.fullmatch(r'[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}', agent)
              and '..' not in agent and valid_id(project))
        return agent, project

    def prompt_permission(self, project):
        connections = self.connections
        check(connections.monitor and connections.cloud and connections._research_owner)
        user = connections.cloud.current_research_user(connections._research_owner)
        permission = user and connections.monitor.prompt_grant(user, project)
        check(permission)
        return permission

    def manage(self, data):
        action = data.get('action')
        if data == {'action': 'list'}:
            with self.lock:
                return {'grants': [{'agent': agent, 'projectId': project, 'grantedAt': grant.issued,
                                    **({'prompts': True} if grant.prompt_grant else {}),
                                    **({'studies': True} if grant.studies else {})}
                                   for (agent, project), grant in sorted(self.grants.items())]}
        scope = self.scope(data)
        if action == 'revoke':
            check(set(data) == {'action', 'agent', 'project'})
            with self.lock:
                check(self.grants.pop(scope, None))
            return {'revoked': True}
        prompts = data.get('prompts') is True
        studies = data.get('studies') is True
        fields = {'action', 'agent', 'project', 'digest'} | ({'studies'} if studies else set())
        check(action == 'grant' and set(data) == (fields | {'prompts'} if prompts else fields)
              and isinstance(data['digest'], str) and re.fullmatch('[0-9a-f]{64}', data['digest']))
        with self.connections.lock:
            grant = Grant(data['digest'], self.identity(scope[1]), utc_now(),
                          self.prompt_permission(scope[1]) if prompts else None, studies)
            with self.lock:
                self.grants[scope] = grant
        return {'granted': True, **({'prompts': True} if prompts else {}), **({'studies': True} if studies else {})}

    def read(self, project, data):
        action = data.get('action')
        fields = {'action', 'agent', 'project'}
        if action == 'projects_list' and set(data) == fields:
            return {'projects': [{'id': project}]}
        diagnostic = action == 'diagnostics'
        check((diagnostic and set(data) == fields | {'run'} and valid_id(data['run']))
              or (action in ('runs_list', 'runs_triage') and set(data) == fields))
        rows = []
        owner = self.services.owner
        for row in self.services.list_project_items(project):
            kind, identifier = row.get('entityType'), row.get('id')
            if (kind not in KINDS or row.get('ownerId') != owner or row.get('projectId') != project
                    or row.get('PK') != owner_partition(owner) or row.get('SK') != f'{kind}#{identifier}'
                    or not valid_id(identifier) or (diagnostic and identifier != data['run'])):
                continue
            status = row.get('status')
            if status == 'DRAFT':
                continue  # Saved calculations are not runs until submitted.
            check(isinstance(status, str) and status.isascii() and status.lower() in STATES)
            if diagnostic or action == 'runs_triage':
                reason = row.get('failureReason')
                category = classify_scientific_failure(reason[:1000] if isinstance(reason, str) else '') if status.lower() == 'failed' else None
            if diagnostic:
                rows.append({'projectId': project, 'runId': identifier, 'status': status, 'diagnostic': category})
            else:
                created = timestamp(row.get('createdAt'))
                check(created and timestamp(row.get('updatedAt') or row['createdAt']))
                summary = project_run_summary(row, kind)
                if kind == 'PROJECT_RUN' and isinstance(row.get('sha256'), str) and re.fullmatch('[a-f0-9]{64}', row['sha256']):
                    summary['snapshotSha256'] = row['sha256']
                if action == 'runs_triage':
                    # Sort before limiting the failure examples. Use timestamps,
                    # not their string order, because fractional precision varies.
                    summary['diagnostic'] = category
                    rows.append((timestamp(summary['updatedAt']), summary))
                else:
                    rows.append((created, summary))
        if diagnostic:
            check(len(rows) == 1)
            return rows[0]
        rows.sort(key=lambda pair: pair[0], reverse=True)
        return {'projectId': project, 'runs': [summary for _, summary in rows]}
