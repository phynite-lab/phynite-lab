"""Google browser handoff. Only a short user code and the verification URL leave the core."""
from __future__ import annotations

import base64
import hashlib
import json
import re
import secrets
import time
from http.client import HTTPException
from typing import Any, Callable
from urllib.parse import urlencode
from urllib.request import Request

from .cloud_client import CloudError


def _invalid() -> CloudError:
    return CloudError(502, "CLOUD_IDENTITY_INVALID", "Could not verify this computer. Start the connection again.")


def _matches(pattern: str, value: Any) -> bool:
    return isinstance(value, str) and bool(re.fullmatch(pattern, value))


def _picture_url(value: Any) -> str:
    return value if _matches(r"https://lh3\.googleusercontent\.com/a-?/[A-Za-z0-9_=-]{1,512}", value) else ""


def _workspace_photo(value: Any) -> str:
    prefix = "data:image/png;base64,"
    if isinstance(value, str) and len(value) <= 300_000 and value.startswith(prefix):
        try:
            if base64.b64decode(value[len(prefix):], validate=True).startswith(b"\x89PNG\r\n\x1a\n"):
                return value
        except ValueError:
            pass
    return ""


def _claims(token: Any, use: str, issuer: str, client: str) -> dict[str, Any]:
    # Only called on the direct, certificate-validated, no-redirect HTTPS
    # token endpoint response (OIDC Core 3.1.3.7). The authenticated API
    # independently authorizes the access token and supplies the owner ID.
    def decode(part: str) -> dict[str, Any]:
        value = json.loads(base64.urlsafe_b64decode(part + "=" * (-len(part) % 4)))
        if not isinstance(value, dict):
            raise _invalid()
        return value

    if not _matches(r"[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+", token):
        raise _invalid()
    try:
        header, body, _ = token.split(".")
        if decode(header).get("alg") != "RS256":
            raise _invalid()
        claims = decode(body)
    except (ValueError, RecursionError):
        raise _invalid() from None
    if (claims.get("iss") != issuer or claims.get("token_use") != use
            or claims.get("aud" if use == "id" else "client_id") != client
            or type(claims.get("exp")) is not int or claims["exp"] <= time.time()
            or not _matches(r"[A-Za-z0-9_-]{1,128}", claims.get("sub"))):
        raise _invalid()
    return claims


class GoogleDevice:
    def __init__(self, request: Callable[..., dict[str, Any]], origin: str, region: str):
        self.request, self.origin, self.region = request, origin, region
        self.research = False
        self.pending: dict[str, Any] | None = None

    def _config(self, data: dict[str, Any]) -> dict[str, str]:
        region = re.escape(self.region)
        if (not _matches(rf"https://[a-z0-9][a-z0-9-]{{0,62}}\.auth\.{region}\.amazoncognito\.com", data.get("hostedUi"))
                or not _matches(rf"https://cognito-idp\.{region}\.amazonaws\.com/{region}_[A-Za-z0-9]+", data.get("issuer"))
                or not _matches(r"[a-zA-Z0-9_+-]{1,128}", data.get("clientId"))):
            raise _invalid()
        return {key: data[key] for key in ("hostedUi", "issuer", "clientId")}

    def current(self) -> dict[str, str] | None:
        if self.pending and self.pending["deadline"] <= time.monotonic():
            self.pending = None
        if self.pending:
            return {"userCode": self.pending["userCode"], "verificationUrl": self.pending["verificationUrl"]}
        return None

    def start(self) -> dict[str, str]:
        active = self.current()
        if active:
            return active
        verifier, nonce = secrets.token_urlsafe(32), secrets.token_urlsafe(32)
        challenge = base64.urlsafe_b64encode(hashlib.sha256(verifier.encode()).digest()).decode().rstrip("=")
        started = time.monotonic()
        data = self.request(self.origin + "/public/auth/device/start", "POST", {"challenge": challenge, "nonce": nonce})
        config = self._config(data)
        if (not all(_matches(r"[A-Za-z0-9_-]{43}", data.get(key)) for key in ("requestId", "deviceSecret"))
                or not _matches(r"[A-Z0-9]{8}", data.get("userCode"))
                or data.get("verificationUrl") != "https://phynitelab.com/auth/device?request=" + data["requestId"]
                or type(data.get("expiresIn")) is not int or not 0 < data["expiresIn"] <= 300):
            raise _invalid()
        public = {"userCode": data["userCode"], "verificationUrl": data["verificationUrl"]}
        self.pending = {**config, **public, "deadline": started + data["expiresIn"], "nonce": nonce, "verifier": verifier,
                        "relay": {"requestId": data["requestId"], "deviceSecret": data["deviceSecret"]}}
        return public

    def cancel(self) -> None:
        flow, self.pending = self.pending, None
        if flow:
            try:
                self.request(self.origin + "/public/auth/device/cancel", "POST", flow["relay"])
            except CloudError:
                # The verifier is already gone. The relay expires independently.
                pass

    def poll(self, user_code: str, *, cancel: bool) -> tuple[str, dict[str, Any] | None]:
        if not self.current() or not self.pending or self.pending["userCode"] != user_code:
            return "expired", None
        if cancel:
            self.cancel()
            return "cancelled", None
        flow = self.pending
        try:
            result = self.request(self.origin + "/public/auth/device/poll", "POST", flow["relay"])
        except CloudError as exc:
            if exc.status in {404, 410}:
                self.pending = None
                return "expired", None
            raise
        if not self.current():
            return "expired", None
        if result.get("status") == "pending":
            return "pending", None
        self.pending = None
        if result.get("status") == "cancelled":
            return "cancelled", None
        if result.get("status") != "approved" or not _matches(r"[A-Za-z0-9_.~-]{1,4096}", result.get("code")):
            raise _invalid()
        try:
            session = self.session(flow, code=result["code"])
        except CloudError as exc:
            if exc.status == 409 and exc.code == "ACCOUNT_SETUP_REQUIRED":
                return "setup-required", None
            raise
        return "approved", session

    def _oauth(self, config: dict[str, str], route: str, **fields: str) -> dict[str, Any]:
        form = urlencode({"client_id": config["clientId"], **fields}).encode()
        try:
            return self.request(config["hostedUi"] + "/oauth2/" + route, "POST", form,
                                {"Content-Type": "application/x-www-form-urlencoded"})
        except CloudError as exc:
            if exc.status in {400, 401}:
                raise CloudError(401, "CLOUD_LOGIN_REQUIRED", "Your Phynite Lab session expired. Reconnect this computer.") from None
            raise

    def revoke(self, saved: dict[str, Any]) -> None:
        self._oauth(self._config(saved), "revoke", token=saved["refreshToken"])

    def account_photo(self, session: dict[str, Any], opener: Any, active: Callable[[], bool]) -> str:
        """An optional read. Never refresh, write a credential or expose a remote URL."""
        user = session["user"]
        headers = {"Authorization": "Bearer " + session["accessToken"]}
        try:
            me = self.request(self.origin + "/federated/v1/research/me?include=accountPhoto", "GET",
                              headers=headers, timeout=3)
            owner = me.get("user")
            if (not isinstance(owner, dict) or owner.get("id") != user["id"]
                    or owner.get("subject") != user["subject"] or me.get("onboarded") is not True):
                return ""
            photo = _workspace_photo(me.get("accountPhoto"))
            if photo or not active():
                return photo
            picture = session.get("picture")
            if picture is None:
                # Pre-upgrade sessions did not retain the ID token's picture.
                issuer = self._config(session)["hostedUi"]
                info = self.request(issuer + "/oauth2/userInfo", "GET", headers=headers, timeout=3)
                if info.get("sub") != user["subject"]:
                    return ""
                picture = info.get("picture")
            url = _picture_url(picture)
            if not url or not active():
                return ""
            # Same no-redirect TLS opener as device login, with a fresh, anonymous request.
            with opener.open(Request(url), timeout=3) as reply:
                if reply.status != 200:
                    return ""
                mime = reply.headers.get("Content-Type", "").split(";")[0].strip().lower()
                data = reply.read(128 * 1024 + 1)
                if len(data) <= 128 * 1024 and (
                    mime == "image/jpeg" and data.startswith(b"\xff\xd8\xff")
                    or mime == "image/png" and data.startswith(b"\x89PNG\r\n\x1a\n")
                    or mime == "image/webp" and data.startswith(b"RIFF") and data[8:12] == b"WEBP"
                ):
                    return "data:" + mime + ";base64," + base64.b64encode(data).decode("ascii")
        except (CloudError, OSError, HTTPException, ValueError, RecursionError):
            # An offline device or missing picture must not interrupt a valid session.
            pass
        return ""

    def user(self, token: str, subject: str, owner: str | None = None) -> dict[str, Any]:
        endpoint = "/federated/v1/research/me" if self.research else "/federated/v1/me"
        me = self.request(self.origin + endpoint, "GET", headers={"Authorization": "Bearer " + token})
        user = me.get("user")
        if self.research:
            spaces = me.get("spaces")
            if (not isinstance(user, dict) or user.get("subject") != subject
                    or not _matches(r"r_[0-9a-f]{32}", user.get("id"))
                    or owner is not None and owner != user["id"]
                    or not isinstance(spaces, list) or not spaces):
                raise _invalid()
            if me.get("onboarded") is not True:
                raise CloudError(409, "ACCOUNT_SETUP_REQUIRED", "Complete setup in Research before connecting.")
            cleaned = []
            for space in spaces:
                if (not isinstance(space, dict) or not _matches(r"[a-z0-9-]{3,48}", space.get("id"))
                        or not _matches(r"[a-f0-9]{32}", space.get("membership"))
                        or not isinstance(space.get("name"), str) or not space["name"]):
                    raise _invalid()
                cleaned.append({k: space[k] for k in ("id", "name", "membership")})
            return {**{k: user.get(k) for k in ("id", "subject", "email", "name")},
                    "pilotAccess": False, "spaces": cleaned}
        if (not isinstance(user, dict) or user.get("subject") != subject
                or not _matches(r"[A-Za-z0-9_-]{1,128}", user.get("id"))
                or type(user.get("pilotAccess")) is not bool or (owner is not None and user["id"] != owner)):
            raise _invalid()
        return {key: user.get(key) for key in ("id", "subject", "email", "name", "pilotAccess")}

    def session(self, saved: dict[str, Any], *, code: str | None = None) -> dict[str, Any]:
        config = self._config(saved)
        if code:
            result = self._oauth(config, "token", grant_type="authorization_code", code=code,
                                 code_verifier=saved["verifier"], redirect_uri="https://phynitelab.com/api/auth/device/callback")
        else:
            result = self._oauth(config, "token", grant_type="refresh_token", refresh_token=saved["refreshToken"])
        access = _claims(result.get("access_token"), "access", config["issuer"], config["clientId"])
        identity = _claims(result.get("id_token"), "id", config["issuer"], config["clientId"])
        refresh = result.get("refresh_token", saved.get("refreshToken"))
        if (not isinstance(refresh, str) or not refresh or access["sub"] != identity["sub"]
                or code and identity.get("nonce") != saved["nonce"]
                or not code and access["sub"] != saved["user"]["subject"]):
            raise _invalid()
        user = self.user(result["access_token"], access["sub"], None if code else saved["user"]["id"])
        # Keep any approved URL outside the public user and status objects.
        picture = {"picture": _picture_url(identity.get("picture"))} if self.research else {}
        return {**config, **picture, "provider": "google", "user": user, "accessToken": result["access_token"],
                "refreshToken": refresh, "expiresAt": min(access["exp"], identity["exp"])}
