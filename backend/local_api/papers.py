"""Private page evidence, held outside archives, sync and the Canvas graph."""
from __future__ import annotations

import hashlib
import re
import threading

from .domain.ai_attachments import extract
from .domain.ai_paper_index import search_document
from .domain.phynite_core import ApiError, utc_now
from .domain.project_sync import canonical
from .evidence import timestamp
from .paper_parameters import parameter_draft
from .sqlite_store import unpack
from .study_science import MD, UNITS, number
from .team_memory import CITATION, valid_claim


def require(condition, message="Review the paper and selected evidence."):
    if not condition:
        raise ApiError(422, message, "PAPER_REVIEW")


def sha(data):
    return hashlib.sha256(data).hexdigest()


def private_key(project, identity):
    return "LOCAL#PAPERS#" + project + "#" + sha(canonical(identity))


def valid_id(value):
    return isinstance(value, str) and re.fullmatch("[0-9a-f]{64}", value)


def row_key(pk, kind, key):
    require(valid_id(key))
    return {"PK": pk, "SK": kind + "#" + key}


def text(value, limit):
    return (isinstance(value, str) and 0 < len(value) <= limit and value.strip()
            and not re.search(r"[\x00-\x08\x0b\x0c\x0e-\x1f\ud800-\udfff]", value))


def public_citation(value):
    return isinstance(value, str) and len(value) <= 240 and re.fullmatch(CITATION, value, re.ASCII)


class PaperLibrary:
    def __init__(self, evidence, studies):
        self.evidence, self.studies = evidence, studies
        self.table = evidence.services.table
        self.parser = threading.BoundedSemaphore(1)

    def load(self, pk, kind, key):
        item = self.table.get_item(Key=row_key(pk, kind, key)).get("Item")
        require(item, "This source is unavailable in the current project.")
        data = item["data"]
        if kind in ("SOURCE", "CLAIM"):
            require(isinstance(data, dict) and data.get("id") == key, "The saved paper identity changed.")
        return data

    def store(self, pk, kind, key, data):
        self.table.put_item(Item={**row_key(pk, kind, key), "data": data})

    def items(self, pk, kind):
        with self.table.atomic() as db:
            return [unpack(row[0])["data"] for row in db.execute(
                "SELECT value FROM records WHERE pk=? AND sk GLOB ? ORDER BY sk", (pk, kind + "#*"))]

    def upload(self, project, raw):
        identity = self.evidence.identity(project)
        pk = private_key(project, identity)
        require(0 < len(raw) <= 10 * 1024**2 and raw.startswith(b"%PDF-"), "Choose a PDF of at most 10 MiB.")
        key = sha(raw)
        # Duplicate bytes need no second parse or new receipt.
        with self.parser:
            if self.table.get_item(Key=row_key(pk, "SOURCE", key)):
                return self.load(pk, "SOURCE", key)
            try:
                document = extract(raw, "local.pdf", "application/pdf")
            except ApiError:
                raise
            except Exception:
                raise ApiError(422, "Could not read the PDF. Check its format and page count.", "PAPER_FORMAT") from None
            require(document["pages"] > 0)
            source = {"id": key, "level": "full-text", "pages": document["pages"],
                      "title": "PDF · " + key[:10], "sha256": key, "indexedAt": utc_now(),
                      "bytes": len(raw), "indexSha256": sha(canonical(document)),
                      "warnings": document["warnings"][:5]}
            with self.table.atomic():
                require(identity == self.evidence.identity(project))
                self.store(pk, "PDF", key, raw)
                self.store(pk, "INDEX", key, document)
                self.store(pk, "SOURCE", key, source)
            return source

    def register(self, pk, data):
        require(set(data) == {"action", "citation", "title", "provider", "abstract", "retrievedAt"})
        require(public_citation(data["citation"]) and text(data["title"], 2000)
                and data["provider"] in ("Crossref", "OpenAlex", "arXiv", "Semantic Scholar")
                and timestamp(data["retrievedAt"]) and (data["abstract"] == "" or text(data["abstract"], 12000)))
        # Revisions with different text or metadata are distinct, even for one DOI.
        key = sha(canonical([data[k] for k in ("citation", "title", "provider", "abstract")]))
        if self.table.get_item(Key=row_key(pk, "SOURCE", key)):
            return self.load(pk, "SOURCE", key)
        source = {k: data[k] for k in ("citation", "title", "provider", "retrievedAt")}
        level = "abstract" if data["abstract"] else "metadata"
        document = {"sections": [{"text": data["abstract"] or data["title"], "reference": level, "sectionIndex": 0}]}
        source.update(id=key, level=level, indexedAt=utc_now(), indexSha256=sha(canonical(document)))
        self.store(pk, "INDEX", key, document)
        self.store(pk, "SOURCE", key, source)
        return source

    def document(self, pk, source):
        index = self.load(pk, "INDEX", source["id"])
        require(sha(canonical(index)) == source["indexSha256"], "The local text index no longer matches this source.")
        return index

    def excerpt(self, pk, source, data):
        index = self.document(pk, source)
        pos, quote = data.get("section"), data.get("quote")
        require(type(pos) is int and 0 <= pos < len(index["sections"]))
        section = index["sections"][pos]
        require(text(quote, 2000) and quote in section["text"],
                "Select an exact excerpt of up to 2,000 characters from one section.")
        require(data.get("method") in ("DFT", "MD"))
        return {"sourceId": source["id"], "level": source["level"], "page": section.get("page"),
                "section": pos, "quote": quote, "quoteSha256": sha(quote.encode()), "method": data["method"],
                "parameters": parameter_draft(quote, data["method"])}

    def claim(self, project, identity, pk, source, data):
        require(set(data) == {"action", "source", "section", "quote", "method", "text", "citation", "result"})
        item = self.excerpt(pk, source, data)
        citation = source.get("citation", data["citation"])
        require(citation == data["citation"])
        claim = {"citation": citation, "level": item["level"], "text": data["text"]}
        # Only a public DOI or arXiv identity is eligible for team memory.
        if not citation:
            require(item["level"] == "full-text")
        require(valid_claim(claim, local=True), "Check the claim and public reference.")
        result = data["result"]
        if result is not None:
            require(item["level"] != "metadata" and isinstance(result, dict) and set(result) == {"metric", "value", "unit"})
            metric = result["metric"]
            require(isinstance(metric, str) and metric in UNITS and result["unit"] == UNITS[metric]
                    and (metric == "energy") == (item["method"] == "DFT") and number(result["value"])
                    and (metric != "tempK" or result["value"] >= 0), "Check the published quantity, value and unit.")
        item.update(text=data["text"], citation=citation, result=result)
        key = sha(canonical(item))
        if self.table.get_item(Key=row_key(pk, "CLAIM", key)):
            return self.verified_claim(pk, key)
        queued = bool(citation) and self.evidence.connections.research_event(list(identity), project, "claim:" + key, {
            "kind": "claim", "state": "RECORDED", "claim": claim})
        item.update(id=key, recordedAt=utc_now(), teamQueued=queued)
        self.store(pk, "CLAIM", key, item)
        return item

    def verified_claim(self, pk, key):
        item = self.load(pk, "CLAIM", key)
        identity = {k: v for k, v in item.items() if k not in ("id", "recordedAt", "teamQueued")}
        require(sha(canonical(identity)) == key, "The saved claim changed. Review the original source.")
        source = self.load(pk, "SOURCE", item["sourceId"])
        # Bind a selection to its retained source, including exact whitespace,
        # section and page. Do not regenerate parameter drafts on parser upgrades.
        index = self.document(pk, source)
        section = index["sections"][item["section"]]
        require(item["level"] == source["level"] and item["page"] == section.get("page")
                and item["quote"] in section["text"] and sha(item["quote"].encode()) == item["quoteSha256"],
                "The saved excerpt no longer matches its page.")
        if source["level"] == "full-text":
            raw = self.load(pk, "PDF", source["id"])
            require(isinstance(raw, bytes) and sha(raw) == source["sha256"] == source["id"],
                    "The retained PDF changed. Review the original file.")
        else:
            abstract = section["text"] if source["level"] == "abstract" else ""
            require(source["citation"] == item["citation"] and source["id"] == sha(canonical(
                [source["citation"], source["title"], source["provider"], abstract])),
                "The publication metadata changed.")
        return item

    @staticmethod
    def reference(item):
        return {k: item[k] for k in ("id", "sourceId", "citation", "page", "quoteSha256", "method", "level",
                                      "parameters", "result")}

    def verify_reference(self, project, identity, link):
        with self.table.atomic():
            item = self.verified_claim(private_key(project, identity), link["id"])
            require(self.reference(item) == link, "The publication link changed. Review the original evidence.")

    def replicate(self, project, pk, data):
        require(set(data) == {"action", "id", "spec"})
        item = self.verified_claim(pk, data["id"])
        spec = data["spec"]
        require(isinstance(spec, dict) and (spec.get("axis") in MD) == (item["method"] == "MD"))
        require(item["level"] != "metadata", "Choose a methods excerpt or an abstract first.")
        result = item["result"]
        if result:
            require(result["metric"] == spec.get("metric"), "Use the same observable and unit as the publication.")
        reference = item["citation"] or "pdf:" + item["sourceId"]
        require(spec.get("reference") == reference)
        link = self.reference(item)
        request_id = sha(canonical([link, spec]))
        row = self.studies.draft(project, spec, key=request_id, replication=link)
        return self.studies.public(row)

    def permission(self, project, identity, pk, data):
        # No session grant can be created here. Replacing the grant also loses
        # every selection, even if the agent has the same name.
        with self.evidence.lock:
            eligible = {agent: grant for (agent, scope), grant in self.evidence.grants.items()
                        if scope == project and grant.identity == identity}
            if data["action"] == "agents":
                require(set(data) == {"action"})
                return {"agents": [{"name": agent, "excerpts": list(grant.excerpts)} for agent, grant in eligible.items()]}
            require(set(data) == {"action", "id", "agent", "allow"} and type(data["allow"]) is bool)
            name = data["agent"]
            require(isinstance(name, str) and name in eligible, "Use an active desktop evidence grant.")
            require(valid_id(data["id"]))
            selected = eligible[name].excerpts
            if data["allow"]:
                with self.table.atomic():
                    require(identity == self.evidence.identity(project))
                    item = self.verified_claim(pk, data["id"])
                require(len(selected) < 20 or item["id"] in selected)
                selected[item["id"]] = {key: item[key] for key in ("id", "page", "citation", "level", "quote", "quoteSha256")}
            else:
                selected.pop(data["id"], None)
            return {"allowed": data["allow"]}

    def handle(self, project, data):
        require(isinstance(data, dict) and isinstance(data.get("action"), str))
        identity = self.evidence.identity(project)
        pk = private_key(project, identity)
        action = data["action"]
        if action in ("agents", "permission"):
            return self.permission(project, identity, pk, data)
        if action == "replicate":
            with self.studies.lock, self.table.atomic():
                require(identity == self.evidence.identity(project))
                return self.replicate(project, pk, data)
        with self.table.atomic():
            require(identity == self.evidence.identity(project))
            if action == "list":
                require(set(data) == {"action"})
                return {"sources": self.items(pk, "SOURCE"), "claims": self.items(pk, "CLAIM")}
            if action == "register":
                return self.register(pk, data)
            source = self.load(pk, "SOURCE", data.get("source"))
            if action == "claim":
                return self.claim(project, identity, pk, source, data)
            if action == "extract":
                require(set(data) == {"action", "source", "method", "section", "quote"})
                return self.excerpt(pk, source, data)
            doc = self.document(pk, source)
            if action == "search":
                require(set(data) == {"action", "source", "query"})
                return search_document(doc, {"query": data["query"]})
            if action == "index":
                require(set(data) == {"action", "source"})
                return {**{k: doc.get(k, []) for k in ("toc", "captions", "references", "pagesIndex")},
                        "sectionCount": len(doc["sections"])}
            require(action == "read" and set(data) == {"action", "source", "section"})
            section = data["section"]
            require(type(section) is int and 0 <= section < len(doc["sections"]))
            return doc["sections"][section]
