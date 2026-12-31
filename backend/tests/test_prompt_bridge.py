"""Real CLI, MCP and hook over the native listener. Google and report transport stay local."""
from __future__ import annotations

from http.server import ThreadingHTTPServer
import json
import os
import shutil
import subprocess
import threading
import unittest

from backend.local_api.desktop_server import DesktopApplication, handler_for
from backend.local_api.evidence import EvidenceAccess
from backend.tests import test_local_research_monitor as monitor
from backend.tests.test_local_evidence import CLI


@unittest.skipUnless(shutil.which("node") and CLI.exists(), "Source checkout with Node.js required")
class PromptBridgeTests(unittest.TestCase):
    def setUp(self):
        fixture = self.fixture = monitor.ResearchTests()
        fixture.setUp()
        self.addCleanup(fixture.doCleanups)
        fixture.login()
        self.directory = fixture.root / "listener"
        app = DesktopApplication(self.directory, 1, "http://127.0.0.1:3000")
        self.addCleanup(app.close)
        app.evidence = EvidenceAccess(fixture.services, fixture.app, app.token)
        server = ThreadingHTTPServer(("127.0.0.1", 0), handler_for(app))
        self.addCleanup(server.server_close)
        app.origin = f"http://127.0.0.1:{server.server_port}"
        app.publish_transport()
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        self.addCleanup(thread.join, 2)
        self.addCleanup(server.shutdown)
        self.project = fixture.project
        self.agent = "fixture-client"
        self.path = self.directory / "private"
        self.live = ["--live", "--data-dir", str(self.directory)]
        self.scope = ["--agent", self.agent, "--project", self.project]
        self.event = {"session": "private.session", "event": "first", "text": "Compare two Si k-point grids in eV/atom."}

    def cli(self, *args, message=None, allowed=True):
        env = {"HOME": str(self.directory), "PATH": os.environ["PATH"], "PHYNITE_AGENT": self.agent,
               "PHYNITE_GRANT_FILE": str(self.path), "PHYNITE_PROJECT_DIR": str(self.directory)}
        raw = message if isinstance(message, str) else json.dumps(message)
        result = subprocess.run([str(CLI), *args], env=env, text=True, input=raw, capture_output=True, timeout=10)
        self.assertEqual(result.returncode, 0 if allowed else 1, result.stderr)
        self.assertNotRegex(result.stdout + result.stderr, r"private\.session|Si k-point|TOKEN_VALUE|private/file")
        if result.stdout and allowed:
            rows = [json.loads(line) for line in result.stdout.splitlines()]
            return rows[0] if len(rows) == 1 else rows

    def grant(self, *extra, allowed=True):
        return self.cli("access", "grant", *self.live, *self.scope, "--credential", str(self.path), *extra,
                        allowed=allowed)

    def enable(self):
        self.fixture.payload["sharePrompts"] = True
        self.fixture.confirm()
        self.assertTrue(self.grant("--prompts")["prompts"])

    def test_confirmed_bridge_deduplicates_and_revocation_is_immediate(self):
        fixture = self.fixture
        fixture.confirm()
        self.grant("--prompts", allowed=False)
        self.assertFalse(self.path.exists())
        self.grant()
        self.cli("prompts", "record", message=self.event, allowed=False)
        self.path = self.directory / "with-prompts"
        self.enable()
        self.assertTrue(self.cli("access", "list", *self.live)["grants"][0]["prompts"])
        for extra in ({"role": "assistant"}, {"project": fixture.other}, {"text": "\0test"}, {"text": " "},
                      {"text": "x" * 12001}, {"text": "\ud800"}, {"session": "private/file"}):
            self.cli("prompts", "record", message={**self.event, **extra}, allowed=False)
        self.assertEqual(self.cli("prompts", "record", message=self.event),
                         {"queued": True, "withheld": False, "duplicate": False})
        def receipt():
            return fixture.app.monitor.status()["shares"][0]["promptReports"][self.project]
        self.assertEqual(receipt(), {"waiting": True, "prompts": 0, "sessions": 0, "withheld": 0, "truncated": False})
        self.assertTrue(self.cli("prompts", "record", message=self.event)["duplicate"])
        self.cli("prompts", "record", message={**self.event, "text": "changed"}, allowed=False)
        sensitive = {**self.event, "event": "second", "text": "password=TOKEN_VALUE"}
        self.assertTrue(self.cli("prompts", "record", message=sensitive)["withheld"])
        fixture.app.tick()
        self.assertEqual(receipt(), {"waiting": False, "prompts": 2, "sessions": 1, "withheld": 1, "truncated": False})
        self.assertTrue(self.cli("prompts", "record", message=self.event)["duplicate"])
        self.assertFalse(receipt()["waiting"])
        report = fixture.reports[-1]
        self.assertNotIn("receipt", json.dumps(report))
        self.assertNotRegex(json.dumps(report), r"private\.session|TOKEN_VALUE|fixture-client")
        prompts = report["projects"][0]["sessions"][0]["prompts"]
        self.assertEqual([p["text"] for p in prompts], [self.event["text"], monitor.WITHHELD])
        with fixture.services.table.atomic() as db:
            saved = db.execute("SELECT value FROM records WHERE pk LIKE 'LOCAL_PROMPTS#%'").fetchall()
            self.assertEqual(len(saved), 2)
            self.assertNotIn("TOKEN_VALUE", str(saved))
        fixture.post(monitor.ROUTE + "stop", fixture.payload)
        self.cli("prompts", "record", message=self.event, allowed=False)
        with fixture.services.table.atomic() as db:
            self.assertFalse(db.execute("SELECT pk FROM records WHERE pk LIKE 'LOCAL_PROMPTS#%'").fetchall())
        fixture.confirm()
        self.cli("prompts", "record", message=self.event, allowed=False)
        self.assertEqual(fixture.reports[-1]["projects"][0]["sessions"], [])
        self.assertEqual(receipt()["prompts"], 0)

    def test_membership_rotation_invalidates_an_existing_agent_even_after_reconfirmation(self):
        self.enable()
        self.fixture.spaces[0]["membership"] = "c" * 32
        self.fixture.post(monitor.google.DEVICE + "access", {"accountId": monitor.USER})
        self.cli("prompts", "record", message=self.event, allowed=False)
        self.fixture.app.tick()
        self.fixture.confirm()
        self.cli("prompts", "record", message=self.event, allowed=False)
        self.assertEqual(self.fixture.reports[-1]["projects"][0]["sessions"], [])

    def test_hook_and_mcp_share_a_session_with_no_transcript(self):
        self.enable()
        hook = {"hook_event_name": "UserPromptSubmit", "cwd": str(self.directory), "transcript_path": "private/file",
                "event_id": "first", "session_id": self.event["session"], "prompt": self.event["text"]}
        for fields in ({"cwd": str(self.directory.parent)}, {"hook_event_name": "Stop"}, {"prompt": ["not text"]}):
            self.cli("prompts", "hook", message={**hook, **fields}, allowed=False)
        self.assertIsNone(self.cli("prompts", "hook", message=hook))
        self.fixture.app.tick()
        followup = {**self.event, "event": "second", "text": "Keep the cutoff fixed. Report ΔE with units."}
        requests = [("initialize", {}), ("tools/list", {}),
                    ("tools/call", {"name": "record_prompt", "arguments": followup})]
        message = "\n".join(json.dumps({"jsonrpc": "2.0", "id": i, "method": name, "params": params})
                            for i, (name, params) in enumerate(requests))
        _, listing, result = self.cli("mcp", "--stdio", message=message)
        tool, = [item for item in listing["result"]["tools"] if item["name"] == "record_prompt"]
        self.assertFalse(tool["annotations"]["readOnlyHint"])
        self.assertTrue(tool["annotations"]["openWorldHint"])
        self.assertTrue(result["result"]["structuredContent"]["queued"])
        self.fixture.app.tick()
        report = self.fixture.reports[-1]
        session, = report["projects"][0]["sessions"]
        self.assertEqual([p["text"] for p in session["prompts"]], [self.event["text"], followup["text"]])
        self.assertNotRegex(json.dumps(report), r"private\.session|private/file|fixture-client")
        self.cli("access", "revoke", *self.live, *self.scope)
        self.cli("prompts", "record", message=self.event, allowed=False)
        _, listing, result = self.cli_mcp_readonly(message)
        self.assertNotIn("record_prompt", [tool["name"] for tool in listing["result"]["tools"]])
        self.assertTrue(result["result"]["isError"])

    def cli_mcp_readonly(self, message):
        self.path = self.directory / "read-only"
        self.grant()
        return self.cli("mcp", "--stdio", message=message)
