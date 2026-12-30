"""Owner-local guides. Only an explicit enable action writes an agent skill."""
from __future__ import annotations

import json
import re
import secrets

from .domain.phynite_core import ApiError, owner_partition
from .external_skills import _LOCATIONS, _status

_KIND = 'LOCAL_EXTERNAL_SKILL'
_FIELDS = {'name': 80, 'description': 300, 'instructions': 16000}
_CORE = (
    ('convergence', 'Convergence review', 'Assess plane-wave cutoffs and k-point sampling for a target observable.',
     """Ask for the observable, tolerance, and comparable run records. Tabulate wavefunction and density cutoffs with units, k-point mesh and shift, smearing, SCF residual and the measured observable.
Compare one changed setting at a time. Check that the structure, functional, pseudopotential checksums, spin and other numerical choices match. Exclude unconverged electronic steps and explain why.
Report signed differences against a stated reference with consistent normalization, such as energy per atom. Check more than one refinement and recheck the proposed cutoff and mesh together. If evidence is incomplete, propose the missing comparisons without claiming convergence."""),
    ('structures', 'Compare structures', 'Identify differences in cells, symmetry and atomic sites.',
     """Record each source, composition, coordinate convention, lattice vectors, units, periodic axes and constraints. Preserve the original atom order.
Before comparing displacements, establish compatible cells and an explicit species-preserving site mapping. State any origin shift, basis change, supercell transform and symmetry tolerance. For skew cells, find the nearest periodic image in the Cartesian metric.
Report changes in lattice parameters and volume per formula unit. Separate homogeneous strain from internal displacements. Flag unresolved mappings, partial occupancies and incompatible compositions instead of forcing a match."""),
    ('phonons', 'Phonon stability', 'Review imaginary modes and identify numerical checks before interpreting instability.',
     """Identify the reference structure, residual forces and stress, phonon method, q points, frequency units and sign convention. Distinguish calculated modes from interpolated bands.
For each suspect mode report its wavevector, branch, eigenvector character if available, and sensitivity to numerical settings. Inspect acoustic translations at Γ, the acoustic sum rule treatment and long-range corrections for polar crystals.
Suggest targeted convergence checks for electronic sampling, force or response thresholds and supercell size or q mesh as appropriate. Avoid declaring instability from a single small negative frequency or claiming full stability from a path alone."""),
    ('equilibration', 'MD equilibration', 'Check trajectory stationarity and uncertainty before choosing a production window.',
     """Identify the unit system, potential version and checksum, integration step, sampling interval, ensemble, constraints, thermostat and barostat settings.
Check time continuity and restarts. Compare temperature and relevant structural observables across successive time blocks. Examine volume or density in NPT, and total energy drift in NVE. Account for energy exchange in thermostatted runs.
Estimate autocorrelation and compare block means with uncertainty. State the proposed discard interval in steps and physical time, justify it with evidence, and flag insufficient effective samples. Keep original frames unchanged."""),
    ('reproducibility', 'Reproducibility audit', 'Trace a reported result to its inputs, software and processing steps.',
     """Select one result and trace it backward through figure, postprocessing, raw output, job, workflow revision and input files. Record identifiers, units and available checksums at each step.
List solver and analysis versions, build options, parallel layout, numerical tolerances, random seeds, structure provenance and potential files. Separate recorded facts from inferred defaults and missing metadata.
Produce a minimal rerun plan with acceptance criteria for numerical agreement. Identify any licensing or privacy constraints before sharing. Do not invent hashes, claim a rerun or submit work without authorization."""),
    ('literature', 'Literature comparison', 'Compare reported materials properties with like-for-like simulation evidence.',
     """Define the property, phase, composition, temperature, pressure and normalization. Use supplied sources and cite the specific figure, table or passage for every reported value.
Build a comparison table with original values and units, transparent conversions, uncertainty, measurement or calculation method and relevant sample conditions. Distinguish experimental values from theoretical predictions.
Flag incompatible conditions, missing evidence and possible systematic differences. Avoid averaging incompatible results. Mark unverifiable citations and identifiers as unresolved rather than inventing them."""),
)
# Reject common credential formats before persistence or writing to a shared skill folder.
_CREDENTIAL = re.compile(
    r'-----BEGIN [A-Z ]*PRIVATE KEY-----|(?:https?://)[^/\s:@]+:[^/\s@]+@'
    r'|\b(?:api[_-]?key|access[_-]?token|refresh[_-]?token|token|password|secret|client[_-]?secret|authorization)'
    r"""["']?\s*[:=]\s*\S|\bBearer\s+[A-Za-z0-9._~+/=-]{8,}"""
    r'|\b(?:sk-(?:ant-|proj-)?|gh[pousr]_|github_pat_|AIza|AKIA|ASIA|npm_)[A-Za-z0-9_-]{16,}'
    r'|\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+', re.I)


def _validate(condition: bool) -> None:
    if not condition:
        raise ApiError(400, 'Check the skill details and try again.', 'SKILL_INVALID')


def _fields(payload: dict) -> dict:
    values = {}
    for key, limit in _FIELDS.items():
        value = payload[key]
        _validate(isinstance(value, str) and 0 < len(value) <= limit and bool(value.strip()))
        _validate(not re.search(r'[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f\ud800-\udfff]', value))
        if key != 'instructions':
            _validate(not re.search(r'[\t\r\n\u2028\u2029]', value))
            value = value.strip()
        if _CREDENTIAL.search(value):
            raise ApiError(400, 'Remove credentials from the skill before saving.', 'SKILL_CREDENTIAL')
        values[key] = value
    return values


def _catalogue(services) -> list[dict]:
    records = services.list_owner_items(services.owner, _KIND)
    return [
        *[dict(id=key, name=name, description=description, instructions=instructions, scope='core', version=1)
          for key, name, description, instructions in _CORE],
        *[{key: row[key] for key in ('id', 'scope', 'version', *_FIELDS)} for row in records],
    ]


def _agents(skill: dict, action: str | None = None) -> dict:
    # No client-supplied path. A personal revision gets a new folder so a disabled
    # older copy is never silently changed, reactivated or removed.
    folder = 'phynite-' + skill['id']
    if skill['scope'] == 'personal':
        folder += '-v' + str(skill['version'])
    _validate(len(folder) <= 64 and bool(re.fullmatch(r'phynite-[a-z0-9]+(?:-[a-z0-9]+)*', folder)))
    description = json.dumps(skill['description'], ensure_ascii=False)
    guide = (f"---\nname: {folder}\ndescription: {description}\n---\n\n"
             f"# {skill['name']}\n\n{skill['instructions']}").encode('utf-8')

    def status(key: str, operation: str | None = None) -> str:
        return _status(_LOCATIONS[key], operation, folder=folder, guides=(guide,), install_missing=action == 'enable')

    states = {key: status(key) for key in _LOCATIONS}
    if action is None:
        return states

    # Preflight every destination before enabling. A conflicting file must
    # never prevent turning off our remaining managed copies.
    enabling = action == 'enable'
    if enabling and any(state not in ('installed', 'disabled', 'not_installed') for state in states.values()):
        raise ApiError(409, 'Check the skill folders and refresh the library.', 'SKILL_FOLDER')
    expected = 'installed' if enabling else 'disabled'
    changed = []
    for key, state in states.items():
        if (state == 'installed') == enabling:
            continue
        states[key] = status(key, action)
        if states[key] != expected:
            # Each rename is exclusive. Undo only this request's changes and
            # leave newly created copies disabled rather than deleting files.
            for previous in reversed(changed):
                status(previous, 'disable' if enabling else 'enable')
            raise ApiError(409, 'Could not change all skill folders. Refresh the library.', 'SKILL_FOLDER')
        changed.append(key)
    return states


def _change(services, skills: list[dict], payload: dict) -> None:
    _validate(isinstance(payload, dict))
    action = payload.get('action')
    _validate(action in ('create', 'update', 'delete', 'enable', 'disable'))
    fields = {'action'} if action == 'create' else {'action', 'id', 'version'}
    if action in ('create', 'update'):
        fields.update(_FIELDS)
    _validate(set(payload) == fields)
    if action == 'create':
        if len(skills) - len(_CORE) >= 64:
            raise ApiError(409, 'This library already has 64 personal skills.', 'SKILL_LIMIT')
        values = _fields(payload)
        slug = re.sub('[^a-z0-9]+', '-', values['name'].lower())[:20].strip('-') or 'skill'
        key = slug + '-' + secrets.token_hex(10)
        version = 1
    else:
        key = payload['id']
        _validate(isinstance(key, str) and type(payload['version']) is int)
        skill = next((item for item in skills if item['id'] == key), None)
        if not skill or skill['version'] != payload['version']:
            raise ApiError(409, 'The skill changed. Refresh the library.', 'SKILL_CONFLICT')
        if action in ('enable', 'disable'):
            _agents(skill, action)
            return
        if skill['scope'] != 'personal':
            raise ApiError(403, 'Built-in skills are read-only.', 'SKILL_READ_ONLY')
        if 'installed' in _agents(skill).values():
            raise ApiError(409, 'Disable this skill first.', 'SKILL_ACTIVE')
        if action == 'delete':
            services.table.delete_item(Key={'PK': owner_partition(services.owner), 'SK': _KIND + '#' + key})
            return
        values = _fields(payload)
        version = skill['version'] + 1
    services.put_item({'PK': owner_partition(services.owner), 'SK': _KIND + '#' + key, 'ownerId': services.owner,
                       'entityType': _KIND, 'id': key, 'scope': 'personal', 'version': version, **values},
                      'attribute_not_exists(PK)' if action == 'create' else None)


def handle(services, method: str, payload: dict) -> dict:
    _validate(method == 'GET' and payload == {} or method == 'POST')
    # Serialize revision checks with activation so concurrent edits cannot
    # detach a newly enabled agent from its saved instructions.
    with services.table.atomic():
        skills = _catalogue(services)
        if method == 'POST':
            _change(services, skills, payload)
            skills = _catalogue(services)
    return {'skills': [{**skill, 'agents': _agents(skill)} for skill in skills]}
