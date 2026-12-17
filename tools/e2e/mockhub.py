"""Local mock of the deskhub v2 app API for CBE tests.
Mimics the handoff: secret path, X-Desk-Key, CORS for one allowed origin, preflight, 4,000-byte cap,
bare 404 for wrong path/key, {"ok":true,"stored":bool}, sessionId dedupe, unchanged summary -> stored false.
Usage: python3 mockhub.py PORT ALLOWED_ORIGIN SECRET KEY LOGFILE
"""
import json, ssl, sys, time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

PORT, ORIGIN, SECRET, KEY, LOG = int(sys.argv[1]), sys.argv[2], sys.argv[3], sys.argv[4], sys.argv[5]
state = {"cbe": None, "events": {}}


def log(entry):
    entry["t"] = time.time()
    with open(LOG, "a") as f:
        f.write(json.dumps(entry) + "\n")


class H(BaseHTTPRequestHandler):
    def log_message(self, *a):
        pass

    def _cors(self):
        if self.headers.get("Origin") == ORIGIN:
            self.send_header("Access-Control-Allow-Origin", ORIGIN)
            self.send_header("Vary", "Origin")

    def _bare404(self):
        self.send_response(404)
        self.send_header("Content-Length", "0")
        self.end_headers()

    def do_OPTIONS(self):
        log({"m": "OPTIONS", "path": self.path, "origin": self.headers.get("Origin"),
             "reqHeaders": self.headers.get("Access-Control-Request-Headers")})
        if self.headers.get("Origin") != ORIGIN or not self.path.startswith(f"/{SECRET}/"):
            return self._bare404()
        self.send_response(204)
        self._cors()
        self.send_header("Access-Control-Allow-Methods", "GET, POST")
        self.send_header("Access-Control-Allow-Headers", "Content-Type, X-Desk-Key")
        self.send_header("Access-Control-Max-Age", "600")
        self.end_headers()

    def do_POST(self):
        n = int(self.headers.get("Content-Length") or 0)
        raw = self.rfile.read(n)
        entry = {"m": "POST", "path": self.path, "origin": self.headers.get("Origin"),
                 "ctype": self.headers.get("Content-Type"), "keyOk": self.headers.get("X-Desk-Key") == KEY,
                 "bytes": len(raw), "body": raw.decode("utf-8", "replace")}
        prefix = f"/{SECRET}/api/in/"
        if not self.path.startswith(prefix) or self.headers.get("X-Desk-Key") != KEY:
            entry["answer"] = 404; log(entry)
            return self._bare404()
        kind = self.path[len(prefix):]
        if n > 4000:
            entry["answer"] = 400; log(entry)
            self.send_response(400); self._cors(); self.end_headers(); return
        try:
            body = json.loads(raw)
        except Exception:
            entry["answer"] = 400; log(entry)
            self.send_response(400); self._cors(); self.end_headers(); return
        stored = False
        if kind == "cbe":
            core = {k: v for k, v in body.items() if k != "at"}
            stored = core != state["cbe"]
            state["cbe"] = core
        elif kind == "cbe_event":
            sid = body.get("sessionId")
            stored = sid not in state["events"]
            state["events"][sid] = body
        else:
            entry["answer"] = 404; log(entry)
            return self._bare404()
        entry["answer"] = 200; entry["stored"] = stored; log(entry)
        out = json.dumps({"ok": True, "stored": stored}).encode()
        self.send_response(200)
        self._cors()
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(out)))
        self.end_headers()
        self.wfile.write(out)


srv = ThreadingHTTPServer(("127.0.0.1", PORT), H)
ctx = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
ctx.load_cert_chain("cert.pem", "key.pem")
srv.socket = ctx.wrap_socket(srv.socket, server_side=True)
srv.serve_forever()
