"""All SSH inputs, services and command responses are disposable fixtures."""
from __future__ import annotations

import json
import os
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from backend.local_api.hpc_profiles import validate_connection
from backend.local_api.hpc_ssh_config import discover_ssh_hosts
from backend.local_worker.hpc_ssh import HpcSshConnection, HpcSshError


class SshConfigTests(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.home = Path(folder.name).resolve()
        self.ssh = self.home / ".ssh"
        self.ssh.mkdir(mode=0o700)
        self.config = self.ssh / "config"
        self.enterContext(patch.dict(os.environ, HOME=str(self.home)))
        self.enterContext(patch("getpass.getuser", return_value="fixture"))
        self.enterContext(patch("subprocess.run", side_effect=AssertionError("unexpected invocation")))
        self.enterContext(patch("socket.create_connection", side_effect=AssertionError("unexpected connection")))

    def test_literal_aliases_and_both_hops_preserve_safe_references(self):
        self.config.write_text("""Include ~/.ssh/conf.d/*.conf
Host login other
    HostName = login.example
    User researcher
    Port 2200
    IdentityFile "~/.ssh/lab_key"
    ProxyJump via@gate:2202
Host login
    Port 9999
Host *
    Port 2222
""")
        parts = self.ssh / "conf.d"
        parts.mkdir()
        (parts / "a.conf").write_text(f"Host gate\n HostName jump.example\n User ignored\n IdentityFile {self.ssh}/gate_key\n")
        (parts / "b.conf").write_text("Host direct\n HostName direct.example\n")
        (self.ssh / "lab_key").write_text("private fixture")
        with patch("os.open", wraps=os.open) as opened:
            data = discover_ssh_hosts()
        self.assertEqual({Path(call.args[0]).name for call in opened.call_args_list}, {"config", "a.conf", "b.conf"})
        self.assertFalse(data["partial"])
        self.assertNotIn(str(self.home), json.dumps(data))
        hosts = {item["alias"]: item["connection"] for item in data["hosts"]}
        self.assertEqual(set(hosts), {"gate", "login", "other", "direct"})
        self.assertEqual(hosts["login"], hosts["other"])
        self.assertEqual(validate_connection(hosts["login"]), {
            "host": "login.example", "username": "researcher", "port": 2200,
            "bastionHost": "jump.example", "bastionUser": "via", "bastionPort": 2202,
            "authKind": "key", "identityFile": "~/.ssh/lab_key", "bastionIdentityFile": "~/.ssh/gate_key",
        })
        self.assertEqual(hosts["direct"], {"host": "direct.example", "username": "fixture", "port": 2222, "authKind": "agent"})

    def test_untrusted_syntax_limits_and_missing_config(self):
        self.assertEqual(discover_ssh_hosts(), {"hosts": [], "partial": False})
        self.config.write_text("""Include ../outside.conf
Include *.conf
Include link/*.conf
Host *.example
 User not-a-host
Host safe
 HostName node.example
 LocalCommand unsafe
Match exec "touch forbidden"
 User secret
Host command
 ProxyCommand ssh jump -W %h:%p
Host chained
 ProxyJump a,b
Host nested
 ProxyJump chained
Host wrong
 HostName %h.foo
Host unsafe
 IdentityFile ~/.ssh/../key
Host out
 IdentityFile /tmp/id
Host denied
 Port 99999
""")
        (self.home / "outside.conf").write_text("Host escaped\n")
        (self.ssh / "link").symlink_to(self.home)
        (self.ssh / "elsewhere.conf").symlink_to(self.home / "outside.conf")
        (self.ssh / "big.conf").write_bytes(b"Host large\n" + b"#" * 270_000)
        (self.ssh / "cycle.conf").write_text("Include cycle.conf\n")
        os.mkfifo(self.ssh / "pipe.conf")
        with patch("os.open", wraps=os.open) as opened:
            data = discover_ssh_hosts()
        self.assertEqual({Path(call.args[0]).name for call in opened.call_args_list}, {"config", "cycle.conf"})
        self.assertEqual(data, {"partial": True, "hosts": [{"alias": "safe", "connection": {
            "host": "node.example", "username": "fixture", "port": 22, "authKind": "agent",
        }}]})
        self.config.write_text("".join(f"Host compute{n}\n" for n in range(250)))
        data = discover_ssh_hosts()
        self.assertTrue(data["partial"])
        self.assertEqual(len(data["hosts"]), 128)
        self.config.chmod(0o666)
        self.assertFalse(discover_ssh_hosts()["hosts"])

    def test_ssh_and_sftp_use_only_strict_generated_config_including_proxyjump(self):
        for name in ("gate", "target"):
            (self.ssh / name).touch(mode=0o600)
        client = HpcSshConnection("login.example", "researcher", private_key_path="~/.ssh/target",
                                  bastion_host="jump.example", bastion_identity_file="~/.ssh/gate",
                                  control_dir=self.home / "control")
        for sftp in (False, True):
            args = client._base_ssh_args(sftp=sftp)
            self.assertIn("ProxyJump=researcher@jump.example:22", args)
            self.assertIn("BatchMode=yes", args)
            self.assertIn("StrictHostKeyChecking=yes", args)
            generated = Path(args[args.index("-F") + 1])
            self.assertEqual(generated.stat().st_mode & 0o777, 0o600)
            config = generated.read_text()
            self.assertIn("StrictHostKeyChecking yes", config)
            self.assertIn("BatchMode yes", config)
            self.assertIn("Host jump.example\n  IdentityFile ~/.ssh/gate", config)
            self.assertNotRegex(config, "Command|Include|Match")
        direct = HpcSshConnection("login.example", "researcher", control_dir=self.home / "control")
        self.assertIn("IdentityFile=none", direct._base_ssh_args())
        self.assertIn(os.devnull, direct._base_ssh_args())
        direct.socket_path.touch()
        with patch.object(direct, "_run_ssh_tool") as run:
            direct.check_socket()
            direct.exit_socket()
        for call in run.call_args_list:
            self.assertIn("-F", call.args[0])
            self.assertIn(os.devnull, call.args[0])
        with self.assertRaises(HpcSshError):
            HpcSshConnection("login.example", "researcher", bastion_host="jump.example",
                             bastion_identity_file="~/.ssh/gate\nInclude anything")

    def test_authenticated_discovery_draft_test_and_cache_do_not_probe_on_read_or_save(self):
        from backend.local_api.desktop_server import DesktopApplication
        from backend.local_api.domain.phynite_core import ApiError
        self.config.write_text("Host login\n User researcher\n")
        app = DesktopApplication(self.home / "data", 8792, "http://127.0.0.1:3000")
        self.addCleanup(app.close)
        headers = {"Authorization": "Bearer " + app.token}

        def request(method, route, body=None):
            raw = json.dumps(body).encode() if body else b""
            return json.loads(app.dispatch(method, "/__local/hpc/" + route, raw, headers, {})["body"])

        with self.assertRaises(ApiError):
            app.dispatch("GET", "/__local/hpc/ssh-hosts", b"", {}, {})
        with self.assertRaises(ApiError):
            app.dispatch("GET", "/__local/hpc/ssh-hosts", b"", headers, {"path": "untrusted"})
        with patch("backend.local_api.hpc_profiles._ssh_client") as client:
            hosts = request("GET", "ssh-hosts")["hosts"]
            draft = {"name": "login", "scheduler": "pbs", "connection": hosts[0]["connection"]}
            self.assertEqual(request("GET", "clusters")["clusters"], [])
            client.assert_not_called()
            client.return_value.probe_connection.return_value = {
                "ok": True, "latencyMs": 1, "suggestedScratchRoot": "/scratch/work",
                "schedulers": {"slurm": False, "pbs": True}, "solvers": {"qe": "/bin/pw.x", "lammps": None},
            }
            client.return_value.check_writable_path.return_value = True
            probe = request("POST", "probe", draft)["probe"]
            self.assertTrue(probe["scratchWritable"])
            self.assertEqual(request("GET", "clusters")["clusters"], [])
            draft["storage"] = {"scratchRoot": "/scratch/work"}
            saved = request("POST", "clusters", draft)["cluster"]
            self.assertEqual(request("GET", "clusters")["probes"], {saved["profileSha256"]: probe})
            with patch("time.monotonic", return_value=1e15):
                self.assertEqual(request("GET", "clusters")["probes"], {})
            request("PUT", f'clusters/{saved["id"]}', {**draft, "scheduler": "slurm"})
            self.assertEqual(request("GET", "clusters")["probes"], {})
            client.assert_called_once()
