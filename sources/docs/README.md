# Notification click test kit

Static test page to check what happens when you click a notification: where the page opens, depending on the notification type and the window state.

- `install/`: installers, one folder per system (`windows/`, `macos-linux/`), each with `install` and `uninstall`.
- `sources/site/`: the test page (served on port 8000).
- `sources/tools/`: the `notiftest` command (`notiftest.py`, plain Python) and its helpers.
- `sources/docs/`: this README and the manual test checklist.

## Requirements
- Windows, macOS or Linux.
- Python 3 (on Windows: `python` or the `py` launcher).
- Node 18+, only for the push tests (see [PUSH.md](PUSH.md)).

## Install the `notiftest` command (once)
**Windows:**
1. Double-click `install\windows\install.cmd` (or run it from a terminal).
2. Open a **new** terminal window.

The installer creates `%USERPROFILE%\bin\notiftest.cmd` and adds that folder to your user PATH. It does not copy the kit.

**macOS / Linux:**
1. Run `sh install/macos-linux/install.sh` from the root of this kit.
2. If it says so, add `~/.local/bin` to your PATH, then open a **new** terminal.

The installer creates the symlink `~/.local/bin/notiftest`. It does not copy the kit.

Check it works: `notiftest help`

## Uninstall
- Windows: double-click `install\windows\uninstall.cmd` (or run it from a terminal). It removes `notiftest.cmd` and, if `%USERPROFILE%\bin` is then empty, removes that folder from your PATH. Open a new terminal afterwards.
- macOS / Linux: run `sh install/macos-linux/uninstall.sh`. It removes the symlink.

## Start the server
From any folder:
```
notiftest start
```
This starts the server and does not open any browser, so you can load `http://localhost:8000/` in your test Firefox. Firefox blocks some ports (for example 6000); if your browser blocks it, stop the server with `notiftest stop` and start it on another port.
Without installing, run `python sources/tools/notiftest.py start` from the root (`python3` on macOS/Linux), and so on.

## Commands
| Command | What it does |
|---|---|
| `notiftest start` | Starts the server in the background on port 8000 (does not open a browser) |
| `notiftest stop` | Stops the server. The page's service workers stay registered; remove them in `about:serviceworkers` if needed |
| `notiftest stop all` | Stops every running notiftest server. Never touches other processes |
| `notiftest restart` | Stop, then start |
| `notiftest status` | Shows whether it runs and whether it answers HTTP |
| `notiftest list` | Lists every notiftest server running now (stopped servers are not listed) |
| `notiftest log` | Shows the last lines of the server logs |

Other port: `notiftest start 8080` (the port goes right after the command; `--port 8080` also works). Use the same port with the other commands, for example `notiftest stop 8080`. Ports must be 1–65535.

The push server starts on demand on the page port + 1 (8000 -> 8001). To choose another port: `notiftest start --push-port 8002` (`notiftest restart --push-port 8002` if it already runs). It must differ from the page port. See [PUSH.md](PUSH.md).

Logs go to `sources/tools/.notiftest/`.

## Running the test
Follow [CHECKLIST.md](CHECKLIST.md). In short:
1. Open the page, press "Configure" and accept.
2. Put the browser in the window state you want to test (see the checklist).
3. Press a notification button, switch windows during the delay, then click the toast.
4. Record where the page opened and the label it shows.

If the log says `NOT scheduled` or `ERROR`, fix that first.
