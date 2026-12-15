import hashlib
import hmac
import json
import re
import secrets
import time
from urllib.parse import urlsplit
from uuid import UUID

import httpx


class BrowserError(Exception):
    pass


def identity(value):
    try:
        if isinstance(value, str) and str(UUID(value)) == value.lower() and UUID(value).int:
            return value.lower()
    except ValueError:
        pass
    raise BrowserError("missing_trusted_context")


def action(params):
    op = params.get("op")
    if set(params) - {"op", "epoch", "fields", "browser_id", "tab_id"} or op not in (
        "list",
        "new_browser",
        "new_tab",
        "select_tab",
        "open",
        "status",
        "observe",
        "fill",
        "click",
        "screenshot",
        "handoff",
        "close",
    ):
        raise BrowserError("invalid_action")
    data = {"op": op, "request": secrets.token_hex(16)}
    if op not in ("list", "new_browser"):
        data["browser_id"] = identity(params.get("browser_id"))
    elif params.get("browser_id"):
        raise BrowserError("unexpected_browser")
    if op not in ("list", "new_browser", "new_tab", "status", "close"):
        tab_id = str(params.get("tab_id", ""))
        if not re.fullmatch(r"[1-9][0-9]{0,6}", tab_id):
            raise BrowserError("invalid_tab")
        data["tab_id"] = int(tab_id)
    elif params.get("tab_id"):
        raise BrowserError("unexpected_tab")
    epoch = params.get("epoch")
    if op in (
        "new_tab",
        "select_tab",
        "fill",
        "click",
        "screenshot",
        "handoff",
        "close",
    ) or (op in ("open", "observe") and epoch not in (None, "")):
        if not re.fullmatch(r"[0-9]{1,16}", str(epoch)) or int(epoch) >= 2**53:
            raise BrowserError("invalid_epoch")
        data["epoch"] = int(epoch)
    elif epoch not in (None, ""):
        raise BrowserError("unexpected_epoch")
    if op == "click":
        data["target"] = "details"
    if op == "fill":
        try:
            fields = json.loads(params.get("fields"))
        except (TypeError, ValueError, RecursionError):
            raise BrowserError("invalid_fields") from None
        if (
            not isinstance(fields, dict)
            or set(fields) != {"customer", "device", "part", "date", "priority", "contact", "issue"}
            or not all(isinstance(v, str) and v.strip() and len(v) <= 1000 for v in fields.values())
        ):
            raise BrowserError("invalid_fields")
        data["fields"] = fields
    elif params.get("fields") not in (None, ""):
        raise BrowserError("unexpected_fields")
    return data


def call(credentials, payload):
    origin = credentials.get("endpoint", "").rstrip("/")
    key = credentials.get("secret", "")
    try:
        url = urlsplit(origin)
        valid = (
            url.hostname
            and not url.username
            and not url.password
            and not url.path
            and not url.query
            and not url.fragment
            and url.port != 0
            and (
                url.scheme == "https"
                or (
                    url.scheme == "http"
                    and url.hostname
                    in (
                        "localhost",
                        "127.0.0.1",
                        "host.docker.internal",
                        "browser-service",
                    )
                )
            )
        )
    except ValueError:
        valid = False
    if not valid or not re.fullmatch(r"[0-9a-f]{64}", key):
        raise BrowserError("invalid_credentials")
    body = json.dumps(
        {**payload, "time": time.time_ns() // 1000000, "nonce": secrets.token_hex(16)},
        ensure_ascii=False,
        separators=(",", ":"),
    ).encode()
    if len(body) > 24576:
        raise BrowserError("payload_too_large")
    headers = {
        "Content-Type": "application/json",
        "X-Key-Id": hashlib.sha256(key.encode()).hexdigest(),
        "X-Sign": hmac.digest(key.encode(), body, "sha256").hex(),
    }
    try:
        with httpx.Client(timeout=35, trust_env=False, follow_redirects=False) as client:
            with client.stream(
                "POST", origin + "/plugin/tool", content=body, headers=headers
            ) as response:
                raw = bytearray()
                for chunk in response.iter_bytes():
                    raw.extend(chunk)
                    if len(raw) > 8 * 1024 * 1024:
                        raise BrowserError("response_too_large")
                result = json.loads(raw)
                if not isinstance(result, dict):
                    raise BrowserError("invalid_response")
                if response.status_code != 200:
                    error = str(result.get("error", "service_error"))
                    raise BrowserError(
                        error if re.fullmatch("[a-z_]{1,64}", error) else "service_error"
                    )
                return result
    except (httpx.HTTPError, ValueError, RecursionError):
        raise BrowserError("outcome_unknown") from None
