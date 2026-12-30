"""Static, local-only discovery. Never invoke ssh -G (it can run Match exec)."""
from __future__ import annotations

import fnmatch
import getpass
import os
import re
import shlex
import stat
from pathlib import Path
from typing import Any

from .hpc_profiles import HOST_RE, USER_RE, SSH_IDENTITY_RE

_MAX_BYTES = 256 * 1024
_MAX_FILES = 32
_MAX_HOSTS = 128
_MAX_ENTRIES = 1024
_JUMP = re.compile(r"(?:(?P<user>[A-Za-z0-9_.@-]+)@)?(?P<host>[A-Za-z0-9_.-]+)(?::(?P<port>[0-9]{1,5}))?")
_OPTIONS = {"hostname", "port", "user", "identityfile", "proxyjump", "proxycommand"}


class _Config:
    def __init__(self, root: Path):
        self.root = root
        self.files: set[Path] = set()
        self.remaining = _MAX_BYTES
        self.entries = _MAX_ENTRIES
        self.patterns = 64
        self.partial = False
        self.aliases: dict[str, str] = {}
        self.blocks: list[tuple[set[str], dict[str, str]]] = []

    def _include(self, pattern: str) -> list[Path]:
        # OpenSSH resolves user Includes relative to ~/.ssh, even in nested files.
        self.patterns -= 1
        if self.patterns < 0:
            raise ValueError
        pattern = pattern.removeprefix("~/.ssh/")
        if pattern.startswith("/"):
            pattern = str(Path(pattern).relative_to(self.root))
        if not re.fullmatch(r"(?:[A-Za-z0-9_.-]+/){0,6}[A-Za-z0-9_.*?-]{1,128}", pattern) or ".." in pattern.split("/"):
            raise ValueError
        parent = self.root
        for component in Path(pattern).parts[:-1]:
            parent = parent / component
            info = parent.lstat()
            if not stat.S_ISDIR(info.st_mode) or info.st_uid != os.getuid() or info.st_mode & 0o022:
                raise ValueError
        found = []
        with os.scandir(parent) as entries:
            for entry in entries:
                self.entries -= 1
                if self.entries < 0:
                    self.partial = True
                    break
                if not fnmatch.fnmatchcase(entry.name, Path(pattern).name):
                    continue
                # A glob like ~/.ssh/* must never turn key files into config inputs.
                if not (entry.name.endswith((".conf", ".config", ".cfg")) or entry.name.startswith("config.")):
                    self.partial = True
                    continue
                found.append(Path(entry.path))
        return sorted(found)

    def _read(self, path: Path) -> str:
        if path in self.files or len(self.files) >= _MAX_FILES or self.remaining <= 0:
            raise ValueError
        self.files.add(path)
        info = path.lstat()
        if (not stat.S_ISREG(info.st_mode) or info.st_nlink != 1 or info.st_size > self.remaining
                or info.st_mode & 0o022 or info.st_uid != os.getuid()):
            raise ValueError
        fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
        with os.fdopen(fd, "rb") as source:
            if not os.path.samestat(info, os.fstat(source.fileno())):
                raise ValueError
            data = source.read(self.remaining + 1)
        self.remaining -= len(data)
        if self.remaining < 0 or b"\x00" in data:
            raise ValueError
        return data.decode("utf-8")

    def parse(self, path: Path, depth: int = 0) -> None:
        if depth > 4:
            raise ValueError
        values: dict[str, str] | None = {}
        global_scope = True
        self.blocks.append(({"*"}, values))
        for line in self._read(path).splitlines():
            if len(line) > 4096:
                self.partial = True
                values = None
                continue
            directive = re.match(r"^\s*([A-Za-z]+)(?:\s*=\s*|\s+)(.*)$", line)
            if not directive:
                continue
            key = directive[1].lower()
            if key == "match":
                values = None
                self.partial = True
                continue
            if key in {"localcommand", "remotecommand", "knownhostscommand"}:
                self.partial = True
                continue
            if key not in {"include", "host"} | _OPTIONS:
                continue
            try:
                args = shlex.split(directive[2], comments=True)
                if key == "include":
                    if values is None or not global_scope:
                        raise ValueError
                    for pattern in args:
                        for child in self._include(pattern):
                            try:
                                self.parse(child, depth + 1)
                            except (ValueError, OSError):
                                self.partial = True
                elif key == "host":
                    names = {name.lower() for name in args if HOST_RE.fullmatch(name) or name == "*"}
                    if len(names) != len(set(arg.lower() for arg in args)) or not names:
                        raise ValueError
                    values = {}
                    global_scope = names == {"*"}
                    self.blocks.append((names, values))
                    for name in args:
                        if name != "*" and len(self.aliases) < _MAX_HOSTS:
                            self.aliases.setdefault(name.lower(), name)
                        elif name != "*":
                            self.partial = True
                elif values is not None:
                    if len(args) != 1:
                        values.setdefault(key, "")
                        raise ValueError
                    values.setdefault(key, args[0])
            except ValueError:
                self.partial = True
                if key == "host":
                    values = None
                elif values is not None and key in _OPTIONS:
                    values[key] = ""
            except OSError:
                self.partial = True

    def _options(self, alias: str) -> dict[str, str]:
        result: dict[str, str] = {}
        for names, options in self.blocks:
            if "*" in names or alias.lower() in names:
                for key, value in options.items():
                    result.setdefault(key, value)
        if result.get("proxycommand", "none").lower() != "none":
            raise ValueError
        return result

    def _endpoint(self, alias: str, local_user: str, user: str | None = None, port: str | None = None):
        options = self._options(alias)
        host = options.get("hostname", alias)
        user = user or options.get("user", local_user)
        port = port or options.get("port", "22")
        if not HOST_RE.fullmatch(host) or not USER_RE.fullmatch(user):
            raise ValueError
        if not re.fullmatch(r"[0-9]{1,5}", port) or not 1 <= int(port) <= 65535:
            raise ValueError
        identity = options.get("identityfile", "none")
        if identity.startswith("/"):
            identity = "~/.ssh/" + str(Path(identity).relative_to(self.root))
        if identity.lower() == "none":
            identity = None
        elif not SSH_IDENTITY_RE.fullmatch(identity):
            raise ValueError
        return host, user, int(port), identity, options.get("proxyjump", "none")

    def connection(self, alias: str, local_user: str) -> dict[str, Any]:
        host, user, port, identity, jump = self._endpoint(alias, local_user)
        result = {"host": host, "username": user, "port": port, "authKind": "key" if identity else "agent"}
        if identity:
            result["identityFile"] = identity
        if jump.lower() != "none":
            match = _JUMP.fullmatch(jump)
            if not match or not HOST_RE.fullmatch(match["host"]):
                raise ValueError
            via, via_user, via_port, via_identity, nested = self._endpoint(
                match["host"], local_user, match["user"], match["port"])
            if nested.lower() != "none" or via.lower() == host.lower():
                raise ValueError
            result.update(bastionHost=via, bastionUser=via_user, bastionPort=via_port)
            if via_identity:
                result["bastionIdentityFile"] = via_identity
        return result


def discover_ssh_hosts() -> dict[str, Any]:
    config = _Config(Path.home() / ".ssh")
    try:
        root = config.root.lstat()
        if not stat.S_ISDIR(root.st_mode) or root.st_uid != os.getuid() or root.st_mode & 0o022:
            raise ValueError
        config.parse(config.root / "config")
        user = getpass.getuser()
    except FileNotFoundError:
        return {"hosts": [], "partial": False}
    except (ValueError, OSError):
        return {"hosts": [], "partial": True}
    hosts = []
    for alias in config.aliases.values():
        try:
            hosts.append({"alias": alias, "connection": config.connection(alias, user)})
        except ValueError:
            config.partial = True
    return {"hosts": hosts, "partial": config.partial}
