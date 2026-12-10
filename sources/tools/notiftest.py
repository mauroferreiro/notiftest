#!/usr/bin/env python3
"""Start, stop and inspect the notification test server (static files on localhost).

Works on Windows, macOS and Linux. Only needs Python 3 (standard library).
Usage: notiftest <start|stop|restart|status|list|log|help> [port] [--push-port N]
"""
import http.client
import json
import os
import signal
import socket
import subprocess
import sys
import time

TOOLS = os.path.dirname(os.path.realpath(__file__))
ROOT = os.path.join(os.path.dirname(TOOLS), "site")
STATE = os.path.join(TOOLS, ".notiftest")
OUT_LOG = os.path.join(STATE, "server.log")
ERR_LOG = os.path.join(STATE, "server.err.log")
COMMANDS = ("start", "stop", "restart", "status", "list", "log", "help")

HELP = f"""Usage: notiftest <command> [port]
       port: 1-65535, default 8000. Works with every command except help.
       Also accepted as --port <n>.
       The push server starts on demand on the page port + 1 (8000 -> 8001). start and restart
       also take --push-port <n> to choose another port for it.

  start    Start the server in the background (does not open a browser)
  stop     Stop this server
           stop all stops every notiftest server
  restart  Stop, then start
  status   Show whether it runs and whether it answers HTTP
  list     Show every notiftest server running now (stopped servers are not listed)
  log      Show the last lines of the server logs
  help     Show this text

Serves: {ROOT}"""


def same_path(a, b):
    return os.path.normcase(os.path.realpath(a)) == os.path.normcase(os.path.realpath(b))


def get_json(port, path):
    """GET path from 127.0.0.1:port. Returns the parsed JSON dict, None if nobody listens, "foreign" otherwise."""
    # Free means we can bind it. Connecting to a free port is slow on Windows (refused connections are retried).
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        if os.name != "nt":
            # A port in TIME_WAIT after a stop is still free. (On Windows this flag would let bind succeed
            # over a live listener.)
            s.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        try:
            s.bind(("127.0.0.1", port))
            return None
        except OSError:
            pass
    try:
        conn = http.client.HTTPConnection("127.0.0.1", port, timeout=1)
        conn.request("GET", path)
        data = json.loads(conn.getresponse().read())
        conn.close()
        return data if isinstance(data, dict) else "foreign"
    except (OSError, ValueError, http.client.HTTPException):
        return "foreign"


def probe(port):
    """The server info if a notiftest server of this kit listens on port, None if the port is free, else "foreign"."""
    data = get_json(port, "/__notiftest")
    if isinstance(data, dict):
        if data.get("service") == "notiftest" and same_path(data.get("root", ""), ROOT):
            return data
        return "foreign"
    return data


def pid_file(port):
    return os.path.join(STATE, f"server-{port}.pid")


def kill(pid):
    try:
        if os.name == "nt":
            # No /T: it would also kill the push server child, even when another page server shares it.
            # stop_push_server decides about that one.
            subprocess.run(["taskkill", "/PID", str(pid), "/F"], capture_output=True)
        else:
            os.kill(pid, signal.SIGTERM)
    except OSError:
        pass


def remove(path):
    try:
        os.remove(path)
    except OSError:
        pass


def detach_args():
    if os.name == "nt":
        return {"creationflags": subprocess.CREATE_NO_WINDOW | subprocess.CREATE_NEW_PROCESS_GROUP}
    return {"start_new_session": True}


def running_ports():
    """Ports where a notiftest server of this kit is running now. Drops stale pid files."""
    ports = []
    try:
        names = os.listdir(STATE)
    except OSError:
        return ports
    for name in names:
        if not (name.startswith("server-") and name.endswith(".pid")):
            continue
        try:
            port = int(name[len("server-"):-len(".pid")])
        except ValueError:
            continue
        state = probe(port)
        if isinstance(state, dict):
            ports.append(port)
        elif state is None:
            remove(pid_file(port))
    return sorted(ports)


def push_pid_file(page_port):
    return os.path.join(STATE, f"push-{page_port}.pid")


def push_pid_ports():
    """Page ports that have a push server pid file (written by serve.py)."""
    try:
        names = os.listdir(STATE)
    except OSError:
        return []
    ports = []
    for name in names:
        if name.startswith("push-") and name.endswith(".pid"):
            try:
                ports.append(int(name[len("push-"):-len(".pid")]))
            except ValueError:
                pass
    return sorted(ports)


def stop_push_server(page_port, force=False):
    """Stops the push server that serve.py started for this page port (it listens on page port + 1 by default).
    It is left alone if another running page server shares the same push port (explicit --push-port),
    unless force is set (stop all: every page server is going away)."""
    path = push_pid_file(page_port)
    try:
        with open(path) as f:
            pid, push_port = (int(x) for x in f.read().split())  # "<pid> <push port>"
    except (OSError, ValueError):
        remove(path)
        return
    for other in ([] if force else running_ports()):
        info = probe(other) if other != page_port else None
        if isinstance(info, dict) and info.get("pushPort") == push_port:
            print(f"Push server on port {push_port} left running: also used by the server on port {other}.")
            return
    data = get_json(push_port, "/status")
    if isinstance(data, dict) and data.get("service") == "notiftest-push":
        kill(pid)
        print(f"Stopped push server on port {push_port} (PID {pid}).")
    remove(path)


def start(port, push_port=None):
    url = f"http://localhost:{port}/"
    state = probe(port)
    if isinstance(state, dict):
        print(f"Server running: {url} (PID {state['pid']})")
        if push_port and state.get("pushPort") != push_port:
            print(f"Note: it already runs with push port {state.get('pushPort')}, not {push_port}. "
                  f"To change it: notiftest restart {port} --push-port {push_port}")
        print(f"If your browser blocks the port, stop it with: notiftest stop {port}")
        return
    if state == "foreign":
        raise SystemExit(f"Port {port} is used by another program, not this server. Free it or pass another port.")
    os.makedirs(STATE, exist_ok=True)
    env = dict(os.environ)
    if push_port:
        env["NOTIFTEST_PUSH_PORT"] = str(push_port)  # serve.py reads it (default: page port + 1)
    with open(OUT_LOG, "ab") as out, open(ERR_LOG, "ab") as err:
        proc = subprocess.Popen([sys.executable, os.path.join(TOOLS, "serve.py"), str(port), ROOT],
                                cwd=ROOT, stdin=subprocess.DEVNULL, stdout=out, stderr=err, env=env,
                                **detach_args())
    for _ in range(20):
        time.sleep(0.25)
        state = probe(port)
        if isinstance(state, dict):
            with open(pid_file(port), "w") as f:
                f.write(str(state["pid"]))
            print(f"Server running: {url} (PID {state['pid']})")
            print(f"If your browser blocks the port, stop it with: notiftest stop {port}")
            return
        if proc.poll() is not None:
            break
    raise SystemExit(f"Server did not start. See {ERR_LOG}")


def stop(port):
    """Stops the server on one port. Returns True if it stopped something."""
    state = probe(port)
    if state == "foreign":
        raise SystemExit(f"Port {port} is used by another program, not this server. Not touching it.")
    stopped = isinstance(state, dict)
    if stopped:
        kill(state["pid"])
        for _ in range(20):
            if probe(port) is None:
                break
            time.sleep(0.1)
    remove(pid_file(port))
    stop_push_server(port)  # each page server owns its push server
    return stopped


def stop_all():
    for page_port in push_pid_ports():
        stop_push_server(page_port, force=True)
    ports = running_ports()
    if not ports:
        print("No notiftest servers running.")
        return
    for port in ports:
        state = probe(port)
        if isinstance(state, dict):
            kill(state["pid"])
            print(f"Stopped server on port {port} (PID {state['pid']}).")
        remove(pid_file(port))


def show_list():
    ports = running_ports()
    if not ports:
        print("No notiftest servers running.")
    for port in ports:
        print(f"http://localhost:{port}/  (PID {probe(port)['pid']})")


def show_status(port):
    state = probe(port)
    if state is None:
        print(f"Stopped: nothing listening on port {port}.")
        return
    if isinstance(state, dict):
        print(f"Listening on port {port}: PID {state['pid']} (this server)")
    else:
        print(f"Listening on port {port}: another process")
    try:
        conn = http.client.HTTPConnection("127.0.0.1", port, timeout=3)
        conn.request("GET", "/")
        print(f"HTTP {conn.getresponse().status} from http://localhost:{port}/")
        conn.close()
    except (OSError, http.client.HTTPException) as e:
        print(f"HTTP check failed: {e}")


def show_log():
    for path in (OUT_LOG, ERR_LOG):
        try:
            with open(path, errors="replace") as f:
                lines = f.read().splitlines()[-40:]
        except OSError:
            continue
        if lines:
            print(f"--- {os.path.basename(path)} (last 40 lines) ---")
            print("\n".join(lines))


def parse(argv):
    command, port, push_port = "help", "8000", None
    positional = []
    i = 0
    while i < len(argv):
        arg = argv[i]
        if arg.lower() in ("-port", "--port", "-p"):
            i += 1
            if i >= len(argv):
                raise SystemExit("Missing value for --port.")
            port = argv[i]
        elif arg.lower() in ("-pushport", "--push-port"):
            i += 1
            if i >= len(argv):
                raise SystemExit("Missing value for --push-port.")
            push_port = argv[i]
        else:
            positional.append(arg)
        i += 1
    if positional:
        command = positional[0].lower()
        if len(positional) > 1:
            port = positional[1]
    if command not in COMMANDS or len(positional) > 2:
        raise SystemExit(f"Unknown usage. Commands: {', '.join(COMMANDS)}")
    if port.lower() == "all":
        port = "all"
    elif not (port.isascii() and port.isdigit() and 1 <= int(port) <= 65535):
        raise SystemExit(f"Invalid port '{port}': use 1-65535 (or 'all' with stop).")
    elif command in ("start", "restart") and push_port is None and int(port) == 65535:
        raise SystemExit("Port 65535 has no free port above it for the push server: pass --push-port <n>.")
    if push_port is not None:
        if command not in ("start", "restart"):
            raise SystemExit("--push-port only works with start and restart.")
        if not (push_port.isascii() and push_port.isdigit() and 1 <= int(push_port) <= 65535):
            raise SystemExit(f"Invalid push port '{push_port}': use 1-65535.")
        push_port = int(push_port)
        if port != "all" and push_port == int(port):
            raise SystemExit("The push port must differ from the page port.")
    return command, port, push_port


def main():
    command, port, push_port = parse(sys.argv[1:])
    if port == "all":
        if command != "stop":
            raise SystemExit("'all' only works with stop. Example: notiftest stop all")
        stop_all()
        return
    port = int(port)
    if command == "start":
        start(port, push_port)
    elif command == "stop":
        print("Stopped." if stop(port) else "Not running.")
    elif command == "restart":
        if stop(port):
            print("Stopped.")
        time.sleep(0.5)
        start(port, push_port)
    elif command == "status":
        show_status(port)
    elif command == "list":
        show_list()
    elif command == "log":
        show_log()
    else:
        print(HELP)


if __name__ == "__main__":
    main()
