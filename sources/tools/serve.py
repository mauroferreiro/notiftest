"""Static server for ../site (same as python -m http.server) plus POST /__start-push.

/__start-push starts `node push/push.mjs serve` on PORT + 1 (or NOTIFTEST_PUSH_PORT) unless our push server
already listens there, running `push.mjs init` first when the keys are missing. Usage: serve.py PORT ROOT
"""
import functools
import http.client
import json
import os
import shutil
import socket
import subprocess
import sys
import threading
import time
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer

PORT = int(sys.argv[1])
ROOT = sys.argv[2]
TOOLS = os.path.dirname(os.path.abspath(__file__))
PUSH_SCRIPT = os.path.join(TOOLS, "push", "push.mjs")
PUSH_CONFIG = os.path.join(ROOT, "push", "config.json")


def push_port_from_env():
    # Default: the page port + 1 (8000 -> 8001). `notiftest start --push-port N` overrides it.
    raw = os.environ.get("NOTIFTEST_PUSH_PORT", str(PORT + 1))
    if not (raw.isascii() and raw.isdigit() and 1 <= int(raw) <= 65535):
        sys.exit(f"Invalid push port '{raw}' (page port + 1 by default): use 1-65535, for example --push-port.")
    return int(raw)


PUSH_PORT = push_port_from_env()
START_LOCK = threading.Lock()
PUSH_LOG = os.path.join(TOOLS, ".notiftest", "push.log")
# One push server per page server, tracked by the page port. Content: "<pid> <push port>".
PUSH_PID = os.path.join(TOOLS, ".notiftest", f"push-{PORT}.pid")


def find_node():
    node = shutil.which("node")
    if node:
        return node
    node_dir = os.path.join(os.path.expanduser("~"), ".mozbuild", "node")
    for rel in ("node.exe", os.path.join("bin", "node")):
        candidate = os.path.join(node_dir, rel)
        if os.path.exists(candidate):
            return candidate
    return None


def probe_push():
    """Who holds the push port: "free", "ours" (our push server) or "foreign" (any other program)."""
    # Free means we can bind it. Connecting to a free port is slow on Windows (refused connections are retried),
    # so a timeout there would look the same as a program that accepts the connection and never answers.
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        if os.name != "nt":
            # Like the servers do: a port in TIME_WAIT after a stop is still free. (On Windows this flag would
            # let bind succeed over a live listener.)
            s.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        try:
            s.bind(("127.0.0.1", PUSH_PORT))
            return "free"
        except OSError:
            pass
    try:
        conn = http.client.HTTPConnection("127.0.0.1", PUSH_PORT, timeout=1)
        conn.request("GET", "/status")
        data = json.loads(conn.getresponse().read())
        conn.close()
        return "ours" if data.get("service") == "notiftest-push" else "foreign"
    except (OSError, ValueError, http.client.HTTPException):
        # The port is taken and the owner is not our server (silent, or answers something else).
        return "foreign"


def log_tail(lines=5):
    try:
        with open(PUSH_LOG, "r", errors="replace") as f:
            return " | ".join(line.strip() for line in f.readlines()[-lines:] if line.strip())
    except OSError:
        return ""


def start_push():
    busy = {"running": False, "error": f"Port {PUSH_PORT} is used by another program, so the push server cannot start. "
                                       "Free that port and try again."}
    state = probe_push()
    if state == "ours":
        return {"running": True, "started": False}
    if state == "foreign":
        return busy
    node = find_node()
    if not node:
        return {"running": False, "error": "Node not found (not in PATH nor in ~/.mozbuild/node)."}
    if os.name == "nt":
        detach = {"creationflags": subprocess.CREATE_NO_WINDOW | subprocess.CREATE_NEW_PROCESS_GROUP}
    else:
        detach = {"start_new_session": True}
    os.makedirs(os.path.dirname(PUSH_LOG), exist_ok=True)
    if not os.path.exists(PUSH_CONFIG):
        subprocess.run([node, PUSH_SCRIPT, "init"], check=False, capture_output=True, **detach)
    with open(PUSH_LOG, "ab") as log:
        proc = subprocess.Popen([node, PUSH_SCRIPT, "serve", "--port", str(PUSH_PORT)], stdout=log, stderr=log,
                                stdin=subprocess.DEVNULL, **detach)
    with open(PUSH_PID, "w") as f:
        f.write(f"{proc.pid} {PUSH_PORT}")  # notiftest stop reads both
    for _ in range(20):
        time.sleep(0.25)
        if proc.poll() is not None:
            # Node died: most likely someone took the port between the check and the start (EADDRINUSE).
            if probe_push() == "foreign":
                return busy
            return {"running": False, "error": "Push server exited at start: " + log_tail()}
        if probe_push() == "ours":
            return {"running": True, "started": True}
    return {"running": False, "error": "Push server did not start. See tools/.notiftest/push.log"}


class Handler(SimpleHTTPRequestHandler):
    # Test pages change often: never let the browser serve a stale copy.
    def end_headers(self):
        self.send_header("Cache-Control", "no-store")
        super().end_headers()

    # Lets `notiftest` tell this server apart from any other program on the port (and learn its PID).
    def do_GET(self):
        if self.path == "/__notiftest":
            body = json.dumps({"service": "notiftest", "pid": os.getpid(), "root": ROOT,
                               "pushPort": PUSH_PORT, "node": find_node(), "pushScript": PUSH_SCRIPT}).encode()
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)
            return
        super().do_GET()

    def do_POST(self):
        if self.path != "/__start-push":
            self.send_error(404)
            return
        # Starting processes is not something another website may trigger: only our own pages (same origin).
        origin = self.headers.get("Origin")
        if origin is not None and origin not in (f"http://localhost:{PORT}", f"http://127.0.0.1:{PORT}"):
            self.send_error(403)
            return
        # Drain the request body so a keep-alive connection stays in sync.
        self.rfile.read(int(self.headers.get("Content-Length") or 0))
        with START_LOCK:  # two requests at once must not both start a push server
            result = start_push()
        body = json.dumps(result).encode()
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)


if __name__ == "__main__":
    handler = functools.partial(Handler, directory=ROOT)
    ThreadingHTTPServer(("127.0.0.1", PORT), handler).serve_forever()
