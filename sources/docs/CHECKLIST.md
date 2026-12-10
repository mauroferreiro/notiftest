# Manual test: notification click

Page folder: `sources\site` in this kit (files: `index.html`, `opened.html`, `sw.js`, `notification-worker.js`, `ff/sw-empty.js`).

Server: `notiftest start` (after installing, from any folder; or `python sources/tools/notiftest.py start` from the root). It serves the `site` folder on port 8000 (127.0.0.1 only).
Browser (replace the placeholders with your build and profile): `<path-to-build>/mach run -profile <profile-dir> http://localhost:8000/`

## Setup
1. Open http://localhost:8000/ in Firefox (reload after kit changes) and click "Configure", then accept the prompt. The log must show `permission: granted` and `service workers: registered`.
2. The two service-worker buttons are sent as Web Push, so they also need Node 18+ (see [PUSH.md](PUSH.md)). Configure subscribes both workers by itself: the log must show `push: sw.js ready` and `push: ff/sw-empty.js ready`.
3. Put the browser in the window state to test (see Window states).
4. Click a button, then prepare the window state before the toast shows (Delay field, default 0 s; it is remembered between runs).
5. Click the toast. Note where the opened page loads and the label it shows.

If the log says `NOT scheduled` or `ERROR`, the test did not run as intended: fix that cause before recording a result.

Pushes can be sent from another browser (for example Edge): there the page only shows the two push buttons and needs no permission. Firefox must be already configured, see [PUSH.md](PUSH.md).

## Buttons (6 runs)
The label shown by the opened page (`opened.html`) is the one the button opens.

Non-persistent (`new Notification()`)
- `Send with navigate` (`non-persistent-navigate`): has `navigate`, created in the page. The parent does the same for a worker, so one button covers both.
- `Page`: no `navigate`, created in the page.
- `Dedicated worker`: no `navigate`, created in a dedicated worker.

Persistent (`showNotification()`)
- `Send with navigate` (`persistent-navigate`): has `navigate`, shown by `sw.js` from the page. Its `data` is `persistent-openWindow`, so the opened label shows whether `navigate` or the service worker won.
- `With handler` (`sw-handler`): sent as a push to `sw.js`, no `navigate`. `notificationclick` calls `openWindow(data)` with `sw-handler-openWindow`.
- `Without handler` (`sw-nohandler`): sent as a push to `ff/sw-empty.js` (scope `/ff/`), no `navigate` and no `notificationclick` handler.

## What to look for
- `Page` / `Dedicated worker`: the log shows `click event received by the PAGE` / `WORKER`. Nothing should open.
- `non-persistent-navigate`, `persistent-navigate`: the `-navigate` label opens and no click event reaches the page or the service worker.
- `sw-handler`: the log shows `service worker: notificationclick received`, then `sw-handler-openWindow` opens.
- `sw-nohandler`: the log shows `service worker: ff/sw-empty.js: push received`. Record what opens (nothing, or the origin as fallback).

## Unverified assumption
- The kit assumes `dom.webnotifications.navigate.enabled` is `true`. Check it in `about:config` before the run and record its value with the results.

## Window states (run each button in these)
- W1: Firefox window on the current desktop.
- W2: Firefox window on ANOTHER virtual desktop.
- W3: Page's window closed, another Firefox window open.

## Record
For each run: button, state, where it opened (same window / new tab / new window / nothing opened), the label shown, and the log lines for that button.
