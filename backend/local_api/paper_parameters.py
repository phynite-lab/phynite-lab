"""Conservative text candidates. The reader never converts or executes a value."""
from __future__ import annotations

import re

_NUMBER = r"[+−-]?(?:[0-9]+(?:\.[0-9]+)?|\.[0-9]+)(?:[EeDd][+−-]?\d+)?"
_GAP = r"\s*(?:(?:=|:|of|was|is|at|to|set to|was set to)\s*)?"
_ENERGY = r"Ry|Rydbergs?|eV|Ha|Hartree"
# A value without an explicit unit stays unresolved. Never guess the unit system
# of a simulation from the preferred units of the local solver.
_FIELDS = {
    "DFT": {
        "ecutwfc": (r"ecutwfc|(?:wave[ -]?function|plane[ -]?wave|kinetic[ -]?energy)\s+(?:energy\s+)?cut[ -]?off", _ENERGY),
        "ecutrho": (r"ecutrho|(?:charge[ -]?)?density\s+(?:energy\s+)?cut[ -]?off", _ENERGY),
        "kMesh": r"(?<![\d.])\d{1,4}\s*[x×]\s*\d{1,4}\s*[x×]\s*\d{1,4}(?!\d|\.\d)",
        "functional": r"\b(?:PBEsol|PBE0|PBE|BLYP|LDA|SCAN|r2SCAN|HSE06|B3LYP)\b",
        "pseudopotential": r"\b(?:PAW|ultra[ -]?soft|USPP|norm[ -]?conserving|ONCV|SSSP|[a-z0-9._-]+\.upf)\b",
        "convergence": (r"conv_thr|(?:SCF|energy)\s+(?:convergence\s+)?(?:threshold|tolerance)", _ENERGY),
    },
    "MD": {
        "temperature": (r"(?:target\s+)?temperature|T", r"K|kelvin|°C"),
        "pressure": (r"(?:target\s+)?pressure", r"bar|kbar|Pa|MPa|GPa|atm"),
        "timeStep": (r"time[ -]?step|dt|Δt", r"fs|ps|ns|femtoseconds?|picoseconds?"),
        "duration": (r"(?:production|equilibration|simulation)(?:\s+run)?\s+(?:time|duration)|duration", r"ps|fs|ns|steps"),
        "ensemble": r"\b(?:NVE|NVT|NPT|NPH)\b",
        "potential": r"\b(?:Lennard[ -]Jones|MEAM|EAM|AIREBO|ReaxFF|Tersoff|Stillinger[ -]Weber|[a-z0-9._-]+\.eam(?:\.alloy)?)\b",
        "seed": (r"velocity(?:\s+|_)seed|random seed", None),
    },
}


def _sampling(before: str, after: str) -> bool:
    # Require an explicit sampling label in the same sentence. Exclude
    # adjacent supercell dimensions even when that sentence also names a mesh.
    left = re.split(r"[.!?;]", before)[-1]
    right = re.split(r"[.!?;]", after)[0]
    if (re.search(r"\bsuper[ -]?cell(?:\s+(?:size|dimensions?))?(?:\s+(?:of|was|were|is|are))?\s*[:=]?\s*$", left, re.I)
            or re.match(r"\s*(?:super[ -]?cell|repetitions?|replicas?)\b", right, re.I)):
        return False
    return bool(re.search(r"\b(?:k[ -]?(?:points?|mesh(?:es)?|grids?)|Monkhorst|Brillouin)\b", left+" "+right, re.I))


def parameter_draft(text: str, method: str) -> list[dict]:
    rows = []
    for field, rule in _FIELDS[method].items():
        if isinstance(rule, tuple):
            label, units = rule
            pattern = rf"(?<!\w)(?:{label})(?!\w){_GAP}(?P<number>{_NUMBER})(?!\d|\.\d)"
            if units:
                pattern += rf"(?:\s*(?P<unit>{units})(?!\w))?"
        else:
            pattern = rule
        candidates = []
        for match in re.finditer(pattern, text, re.IGNORECASE):
            after = text[match.end():match.end()+28]
            before = text[max(0, match.start()-64):match.start()]
            if field == "kMesh" and not _sampling(before, after):
                continue
            value = match.groupdict().get("number", match.group())
            unit = match.groupdict().get("unit") or ""
            uncertain = bool(isinstance(rule, tuple) and rule[1] and not unit)
            if isinstance(rule, tuple):
                if re.match(r"\s*(?:[/±–—]|\+\s*/\s*[-−]|(?:-|to|and|or|,)\s*[+−-]?\d)", after):
                    uncertain = True
                if value.startswith(("-", "−")) and field != "pressure" and unit.lower() != "°c":
                    uncertain = True
                if field == "seed" and (not value.isdecimal() or not value.strip("0")):
                    uncertain = True
            if field == "kMesh" and any(int(n) == 0 for n in re.findall(r"\d+", value)):
                uncertain = True
            item = {"value": value, "unit": unit, "source": match.group(), "uncertain": uncertain}
            if item not in candidates:
                candidates.append(item)
            if len(candidates) == 16:
                break
        status = "missing"
        if candidates:
            distinct = {(c["value"], c["unit"]) for c in candidates}
            status = "ambiguous" if len(distinct) != 1 or any(c["uncertain"] for c in candidates) else "candidate"
        rows.append({"field": field, "status": status, "candidates": candidates})
    return rows
