"""Run from the repo root with Python 3.12, dify_plugin, Docker and a prepared worker image."""

import json
import os
import secrets
import socket
import subprocess
import sys
import tempfile
import time
import zipfile
from pathlib import Path
from uuid import uuid4


def uid():
    return str(uuid4())


def port():
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        return sock.getsockname()[1]


root = Path.cwd()
with tempfile.TemporaryDirectory() as tmp:
    folder = Path(tmp)
    with zipfile.ZipFile("dist/browser_control-0.0.1.difypkg") as package:
        package.extractall(folder)
    sys.path.insert(0, tmp)
    from browser_client import BrowserError, call
    from dify_plugin.errors.tool import ToolProviderCredentialValidationError
    from provider.browser_control import BrowserProvider
    from tools.browser_control import BrowserTool

    a, b, app, conv = uid(), uid(), uid(), uid()
    grants = folder / "grants.json"
    secret = secrets.token_hex(32)
    accounts = (
        json.loads(Path(".local/test-accounts.json").read_text())
        if os.environ.get("TEST_PORTAL")
        else {}
    )
    grants.write_text(
        json.dumps(
            [
                dict(
                    secret=secret,
                    user_from="end-user",
                    users={
                        a: accounts.get("alice", {}).get("account_id", uid()),
                        b: accounts.get("bob", {}).get("account_id", uid()),
                    },
                )
            ]
        )
    )
    api, portal = port(), port()
    env = dict(
        os.environ,
        DEPLOYMENT_ID="plugin-" + uid(),
        PLUGIN_GRANTS=str(grants),
        SERVICE_PORT=str(api),
        SERVICE_BIND="127.0.0.1",
        PORTAL_PORT=str(portal),
        PORTAL_BIND="127.0.0.1",
        PUBLIC_ORIGIN=f"https://localhost:{portal}",
    )
    credentials = dict(endpoint=f"http://127.0.0.1:{api}", secret=secret)
    server = subprocess.Popen(["node", "service.mjs"], env=env)
    try:
        for _ in range(100):
            if server.poll() is not None:
                raise RuntimeError("service failed to start")
            try:
                if call(credentials, {"check": True})["ok"]:
                    break
            except BrowserError:
                time.sleep(0.1)
        provider = BrowserProvider()
        provider._validate_credentials(credentials)
        try:
            provider._validate_credentials(dict(credentials, secret="0" * 64))
            raise AssertionError("bad credential accepted")
        except ToolProviderCredentialValidationError:
            pass

        def invoke(op, user=a, conversation=conv, application=app, **params):
            tool = BrowserTool.from_credentials(credentials, user_id=user)
            tool.session.app_id = application
            tool.session.conversation_id = conversation
            return list(tool.invoke({"op": op, **params}))[0].message.json_object

        assert invoke("list", user=None)["error"] == "missing_trusted_context"
        assert invoke("list", user=uid())["error"] == "unbound_user"
        assert invoke("list", user_id=b)["error"] == "invalid_action"
        assert invoke("submit")["error"] == "invalid_action"
        first = invoke("new_browser", conversation=None, application=None)
        sid = first["browser_id"]

        def browser(op, **kw):
            return invoke(op, browser_id=sid, **kw)

        assert invoke("list", conversation=uid())["browsers"][0]["browser_id"] == sid
        second = invoke("new_browser")
        assert second["browser_id"] != sid
        assert invoke("list", user=b)["browsers"] == []
        assert browser("status", user=b)["error"] == "unavailable"
        page2 = browser("new_tab", epoch=str(first["epoch"]))
        assert page2["tabs"] == [1, 2] and page2["tab_id"] == 2
        assert browser("open", tab_id="1")["error"] == "select_tab_first"
        switch = browser("select_tab", tab_id="1", epoch=str(page2["epoch"]))
        assert switch["tab_id"] == 1
        waiting = browser("open", tab_id="1")
        assert waiting["page"] == "verification" and waiting["state"] == "waiting"
        for op in ("observe", "screenshot", "new_tab"):
            params = {} if op == "observe" else {"epoch": str(waiting["epoch"])}
            if op != "new_tab":
                params["tab_id"] = "1"
            assert browser(op, **params)["error"] == "human_or_review_required"
        if os.environ.get("TEST_PORTAL"):
            subprocess.run(
                [
                    "node",
                    "tests/directory.mjs",
                    str(portal),
                    sid,
                    str(second["browser_number"]),
                ],
                check=True,
            )
            assert browser("observe", tab_id="2")["page"] == "blank"
            opened = browser("open", tab_id="2")
            assert opened["page"] == "verification"
            thread = "form-" + uid()
            link = Path(f".local/alice-{thread}-viewer.md")
            expected = Path(f".local/{thread}.expected.json")
            link.write_text(opened["viewer_url"])
            try:
                subprocess.run(["node", "tests/operator.mjs", "login", thread], check=True)
                form = browser("observe", tab_id="2")
                assert form["page"] == "form", form
                sample = Path("fixture/sample-request.txt").read_text().splitlines()
                names = ["customer", "device", "part", "date", "priority", "contact", "issue"]
                values = dict(
                    zip(names, [line.split(": ", 1)[1] for line in sample[1:8]], strict=True)
                )
                filled = browser(
                    "fill", tab_id="2", epoch=str(form["epoch"]), fields=json.dumps(values)
                )
                assert filled["page"] == "form", filled
                review = browser("handoff", tab_id="2", epoch=str(filled["epoch"]))
                assert review["state"] == "waiting"
                subprocess.run(["node", "tests/operator.mjs", "submit", thread], check=True)
                receipt = browser("observe", tab_id="2")
                assert receipt["page"] == "receipt", receipt
                assert receipt["ticket"]["fields"] == {**values, **json.loads(expected.read_text())}
                print("PASS demo verification, sample form, human edits and receipt")
            finally:
                link.unlink(missing_ok=True)
                expected.unlink(missing_ok=True)
        print(
            "PASS packaged SDK, user-only context, two browsers, real Chrome tabs, isolation and takeover barrier"
        )
    finally:
        server.terminate()
        server.wait(timeout=35)
