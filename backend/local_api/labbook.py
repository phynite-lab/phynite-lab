"""Workspace discussions are local records, outside project exports and sync."""
from __future__ import annotations

import re
import secrets

from .domain.phynite_core import ApiError, owner_partition, public_item, require_project, utc_now

KIND = 'LOCAL_LABBOOK'
STATES = ('open', 'progress', 'resolved')
CATEGORIES = ('question', 'issue', 'decision', 'observation', 'note')


def validate(condition: bool) -> None:
    if not condition:
        raise ApiError(400, 'Check the Labbook entry and try again.', 'LABBOOK_INVALID')


def text(value, limit: int, optional=False) -> str:
    validate(isinstance(value, str) and (optional or bool(value.strip())) and len(value) <= limit)
    try:
        value.encode('utf-8')
    except UnicodeError:
        validate(False)
    return value


def handle(services, method: str, key: str | None, payload: dict) -> dict:
    owner = services.owner
    if method == 'GET' and not key:
        entries = sorted(services.list_owner_items(owner, KIND), key=lambda row: row['updatedAt'], reverse=True)
        return {'entries': [public_item(row) for row in entries]}
    validate(isinstance(payload, dict))
    now = utc_now()
    with services.table.atomic():
        if method == 'POST' and not key:
            required = {'title', 'body', 'state', 'project'}
            validate(required <= set(payload) <= required | {'category', 'assigned'} and payload['state'] in STATES)
            category = payload.get('category', 'question')
            assigned = payload.get('assigned', False)
            validate(category in CATEGORIES and type(assigned) is bool)
            project = text(payload['project'], 200, optional=True)
            if project:
                require_project(services, owner, project)
            key = secrets.token_hex(16)
            row = {'PK': owner_partition(owner), 'SK': KIND + '#' + key, 'entityType': KIND, 'ownerId': owner,
                   'id': key, 'title': text(payload['title'], 160).strip(), 'body': text(payload['body'], 16000, optional=True),
                   'project': project, 'category': category, 'assigned': assigned,
                   'state': payload['state'], 'createdAt': now, 'revision': 0, 'replies': [], 'trashed': False}
        else:
            validate(method == 'PUT' and key is not None and bool(re.fullmatch('[0-9a-f]{32}', key)))
            row = services.get_item(owner, KIND, key)
            if not row:
                raise ApiError(404, 'This entry is no longer available.', 'LABBOOK_MISSING')
            if type(payload.get('revision')) is not int or payload['revision'] != row['revision']:
                raise ApiError(409, 'The entry changed. Refresh before submitting this change.', 'LABBOOK_CONFLICT')
            action = payload.get('action')
            validate(set(payload) == {'action', 'revision'} | ({'value'} if action in ('reply', 'move', 'assign', 'edit') else set()))
            event = {'type': action, 'createdAt': now, 'revision': row['revision'] + 1}
            if row['trashed']:
                validate(action in ('restore', 'purge'))
                if action == 'purge':
                    services.table.delete_item(Key={'PK': row['PK'], 'SK': row['SK']})
                    return {'deleted': key}
                row['trashed'] = False
            elif action == 'trash':
                row['trashed'] = True
            elif action == 'edit':
                value = payload['value']
                validate(isinstance(value, dict) and set(value) == {'title', 'body'})
                title = text(value['title'], 160).strip()
                body = text(value['body'], 16000, optional=True)
                if (title, body) == (row['title'], row['body']):
                    return {'entry': public_item(row)}
                event['renamed'] = title != row['title']
                row.update(title=title, body=body)
            elif action == 'assign':
                validate(type(payload['value']) is bool)
                event['assigned'] = row['assigned'] = payload['value']
            elif action == 'move':
                validate(payload['value'] in STATES)
                event['state'] = row['state'] = payload['value']
            else:
                validate(action == 'reply' and len(row['replies']) < 500)
                event['replyIndex'] = len(row['replies'])
                row['replies'].append({'body': text(payload['value'], 4000), 'createdAt': now})
            row.setdefault('activity', []).append(event)
        row.update(updatedAt=now, revision=row['revision'] + 1)
        services.put_item(row)
        return {'entry': public_item(row)}
