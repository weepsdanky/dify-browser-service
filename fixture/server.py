"""Local fictional maintenance portal. No connection to any business system."""

import json
import os
import secrets
import time
from http.cookies import SimpleCookie
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import Lock

submit_lock = Lock()
ROOT = Path(__file__).parent
sessions = {}


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def session(self):
        c = SimpleCookie(self.headers.get("Cookie", ""))
        sid = c["demo"].value if "demo" in c else ""
        return sessions.get(sid)

    def send(self, status, data, kind="application/json", cookie=None):
        b = (
            data.encode()
            if isinstance(data, str)
            else json.dumps(data, ensure_ascii=False).encode()
        )
        self.send_response(status)
        self.send_header("Content-Type", kind + "; charset=utf-8")
        self.send_header("Cache-Control", "no-store")
        if cookie:
            self.send_header("Set-Cookie", cookie)
        self.end_headers()
        self.wfile.write(b)

    def do_GET(self):
        if self.path == "/":
            return self.send(200, (ROOT / "portal.html").read_text(), "text/html")
        if self.path == "/state":
            return self.send(200, self.session() or {"authenticated": False})
        self.send(404, {"error": "not found"})

    def do_POST(self):
        with submit_lock:
            if not Path("/tmp/human").is_file():
                return self.send(403, {"error": "human lease required"})
            self.authorized_post()

    def authorized_post(self):
        data = json.loads(self.rfile.read(int(self.headers.get("Content-Length", 0))) or "{}")
        if self.path == "/login":
            if data.get("code") != os.environ["DEMO_VERIFICATION_CODE"]:
                return self.send(403, {"error": "Incorrect code. Ask the operator to try again."})
            sid = secrets.token_hex(20)
            state = {
                "authenticated": True,
                "ticket": None,
                "events": [
                    {
                        "time": time.strftime("%H:%M:%S"),
                        "action": "Code verified. Request form opened.",
                    }
                ],
            }
            sessions[sid] = state
            return self.send(200, state, cookie=f"demo={sid}; HttpOnly; SameSite=Lax; Path=/")
        state = self.session()
        if not state:
            return self.send(401, {"error": "The operator must verify access first."})
        if self.path == "/submit":
            if state["ticket"]:
                return self.send(409, {"error": "Already submitted. Check the existing receipt."})
            if not all(
                data.get(k)
                for k in [
                    "customer",
                    "device",
                    "part",
                    "date",
                    "priority",
                    "issue",
                    "contact",
                ]
            ):
                return self.send(400, {"error": "Complete all required fields."})
            state["ticket"] = {
                "id": "DEMO-" + secrets.token_hex(3).upper(),
                "fields": data,
                "submitted_at": time.strftime("%Y-%m-%d %H:%M:%S"),
            }
            Path("/tmp/receipt.json").write_text(json.dumps(state["ticket"]))
            state["events"].append(
                {
                    "time": time.strftime("%H:%M:%S"),
                    "action": "Request created " + state["ticket"]["id"],
                }
            )
            return self.send(200, state)
        self.send(404, {"error": "not found"})


ThreadingHTTPServer(("127.0.0.1", 16081), Handler).serve_forever()
