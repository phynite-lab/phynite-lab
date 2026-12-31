"""End-to-end checks through the local compiler, graph store and execution snapshot."""
import hashlib
import json
from pathlib import Path
import tempfile
import unittest

from backend.local_api.domain.api import PhyniteApi
from backend.local_api.domain.phynite_core import ApiError, owner_partition
from backend.local_api.domain.project_workflow import ProjectWorkflowApi, validate_graph
from backend.local_api.services import LocalServices


def tool(name, **values):
    source = (Path(__file__).parents[2] / "examples" / "tools" / (name + ".json")).read_bytes()
    return {"id": name, "name": name, "position": {"x": 0, "y": 0}, "kind": "tool", "resources": [],
            "configuration": {"source": source.decode(), "sha256": hashlib.sha256(source).hexdigest(),
                              "values": values}}


def workflow(*nodes):
    edges = [{"id": f"link_{i}", "source": src["id"], "target": dst["id"],
              "port": "structure" if src["kind"] == "structure" else "scalar"}
             for i, (src, dst) in enumerate(zip(nodes, nodes[1:]))]
    return {"version": 1, "projectId": "study", "nodes": list(nodes), "edges": edges, "groups": []}


class ToolNodes(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        services = LocalServices(Path(directory.name), "http://127.0.0.1:8792", "http://127.0.0.1:3000")
        self.api = ProjectWorkflowApi(PhyniteApi(services))
        services.put_item({"PK": owner_partition("owner"), "SK": "PROJECT#study", "id": "study", "entityType": "PROJECT"})

    def execute(self, graph):
        self.api.save("owner", "study", {"workflow": graph, "baseRevision": 0})
        plan, _ = self.api.plan("owner", "study", {"revision": 1})
        self.assertEqual(plan["errors"], [])
        body = {"revision": 1, "idempotencyKey": "test-approved-run-01", "compilerSha256": plan["compilerSha256"]}
        run = self.api.start("owner", "study", body)["run"]
        self.assertEqual(run["status"], "completed", run)
        self.assertEqual(self.api.start("owner", "study", body)["run"]["id"], run["id"])
        with self.assertRaises(ApiError):
            self.api.get_run("other", "study", run["id"])
        return run["attempts"]

    def test_example_from_studio_is_reproducible_without_a_solver(self):
        node = tool("energy-window", display="eV")
        node["configuration"]["scalar"] = "0.125"
        result = self.execute(workflow(node))[0]["result"]["scalar"]
        self.assertEqual((result["value"], result["unit"], result["display"]), ("125", "meV", "0.125"))
        self.assertEqual(result["manifestSha256"], node["configuration"]["sha256"])
        self.assertTrue(result["comparison"]["withinTolerance"])
        self.assertEqual(self.api.load("owner", "study")["workflow"]["nodes"], [node])

    def test_verified_structure_chained_into_exact_conversion(self):
        cell = {"lattice": {"a": 2, "b": 3, "c": 4, "alpha": 90, "beta": 90, "gamma": 90,
                            "vectors": [[2, 0, 0], [0, 3, 0], [0, 0, 4]], "periodic": [True]*3},
                "atoms": [{"species": "Si", "x": 0, "y": 0, "z": 0}]}
        key, checksum = self.api.write_json("owner", "study", "derived-structures", cell)
        self.api.put_new("owner", "STRUCTURE", "saved", {"projectId": "study", "objectKey": key, "sha256": checksum})
        source = {"id": "s", "kind": "structure", "name": "cell", "configuration": {"structure": cell},
                  "position": {"x": 0, "y": 0}, "resources": [{"id": "saved", "kind": "structure", "sha256": checksum}]}
        _, measured, converted = self.execute(workflow(source, tool("cell-volume"), tool("volume-scale")))
        self.assertEqual(measured["result"]["scalar"]["value"], "24")
        result = converted["result"]["scalar"]
        self.assertEqual(result["inputFingerprint"], measured["fingerprint"])
        self.assertEqual((result["value"], result["unit"]), ("0.024", "nm³"))

    def test_changes_to_inputs_but_not_layout_mark_result_outdated(self):
        node = tool("energy-window", reference=1e-7)
        node["configuration"]["scalar"] = "1e-10"
        graph = workflow(node)
        self.execute(graph)
        run = self.api.services.list_owner_items("owner", "PROJECT_RUN")[0]
        def stale():
            return self.api.get_run("owner", "study", run["id"])["run"]["attempts"][0]["outdated"]
        node["position"]["x"] = 50
        self.api.save("owner", "study", {"workflow": graph, "baseRevision": 1})
        self.assertFalse(stale())
        node["configuration"]["scalar"] = "1e-9"
        self.api.save("owner", "study", {"workflow": graph, "baseRevision": 2})
        self.assertTrue(stale())

    def test_invalid_inputs_cannot_reach_dispatch(self):
        for patch in [{"sha256": "f"*64}, {"values": {"tolerance": 0}}, {"values": {"compare": 1}}, {"execution": {}}]:
            source = tool("energy-window")
            source["configuration"].update(patch)
            with self.assertRaises(ApiError):
                validate_graph(workflow(source), "study")
        with self.assertRaises(ApiError):
            validate_graph(workflow(tool("cell-volume"), tool("energy-window")), "study")
        unsafe = tool("energy-window")
        config = unsafe["configuration"]
        config["source"] = json.dumps({**json.loads(config["source"]), "executable": "test"})
        config["sha256"] = hashlib.sha256(config["source"].encode()).hexdigest()
        with self.assertRaises(ApiError):
            validate_graph(workflow(unsafe), "study")
        self.api.save("owner", "study", {"workflow": workflow(tool("energy-window")), "baseRevision": 0})
        plan, _ = self.api.plan("owner", "study", {"revision": 1})
        self.assertIn("decimal", plan["errors"][0]["message"])
