# Web Push test

Sends real Web Push messages to a Firefox, to test persistent notifications that come from a push (not from the page). The main page (`/`) is both: it subscribes the service workers in Firefox and its two service-worker buttons send the pushes.

Needs Node 18+ (no npm install; the sender has no dependencies). The Firefox build tree has one at `%USERPROFILE%\.mozbuild\node\node.exe` (Windows) or `~/.mozbuild/node/bin/node` (macOS/Linux).

## Once
```
node sources\tools\push\push.mjs init
```
Creates the VAPID keys (`tools\push\vapid.json`) and `site\push\config.json` (the public key the page uses). Both are git-ignored. Re-running `init --force` invalidates existing subscriptions.

## Each session
1. `notiftest start` (serves the pages on 8000).
2. In the test Firefox open `http://localhost:8000/` and press "Configure" (the only manual step, Firefox needs a click for the permission prompt). The page then subscribes `sw.js` to push by itself and hands the subscription to the push server, which the page server starts on demand (it also runs `init` the first time). It does this each time Configure is pressed, only in Firefox, so opening the page in Edge never replaces Firefox's subscription.
3. Send a push from any browser (Edge, for example), no permission needed there:
   - On the main page, the buttons "With handler (openWindow(data)), sent as a push" and "Without handler (scope /ff/), sent as a push" send one (the Delay field applies). Each service worker registration has its own subscription: the first button goes to `sw.js` (click handled, opens `data`), the second to `ff/sw-empty.js` (push handler only, no `notificationclick`). The page subscribes both by itself in Firefox. CLI: `--target root|ff`.

The push server stores the subscriptions and sends the pushes, because the browser cannot do it alone. Each page server starts its own on the page port + 1 (page 8000 -> push 8001, page 8080 -> push 8081), on demand and only if our push server is not already there. If another program holds that port, the page's green/red label turns red and the log says so. To use another port: `notiftest start --push-port 8002` (or `notiftest restart --push-port 8002` if it already runs). `notiftest stop <port>` stops the push server of that page port too.

Subscriptions are stored per origin (`http://localhost:8000`, `http://localhost:8080`...) in `tools\push\subscriptions.json`, and a push sent from a page goes to the Firefox subscribed with that same origin. So open the same URL (same port, and `localhost` not `127.0.0.1`) in Firefox and in the sender browser. If that origin has no subscription yet, the page shows an error saying which URL to configure. Manual start: `node sources\tools\push\push.mjs serve --port 8001`.

Pushes carry no `navigate`, so the click goes to the service worker. For `sw.js`, `data` is `/opened.html?sw-handler-openWindow` on the origin of the sending page, and `notificationclick` opens it. TTL is 3600 s, so a push sent while Firefox is closed survives until the notification helper (checks every 60 s) wakes Firefox.

The main page log (in Firefox) shows "Push received…" and "Notification click received…" from `sw.js`. In the sending browser, "sent" means the push service accepted the push.

The two "Copy command" buttons next to those push buttons copy a terminal command that sends the same push (the push server encrypts it; the command only posts it with `curl`), ready to paste in any terminal. There is also a terminal sender: `node push.mjs send --title Hi --body test --url http://localhost:8000/opened.html?push` (uses the stored subscription of the origin, `http://localhost:8000` unless you pass `--origin`; options `--title`, `--body`, `--url`, `--navigate`, `--ttl`, `--delay`, `--target root|ff`, `--origin`, `--sub FILE`).

## Testing with Firefox closed
The push service (autopush) keeps the message until its TTL expires, so you can:
1. Send with a long TTL while Firefox is closed (for example 3600). Firefox delivers it when it starts.
2. Or send with Firefox open, close Firefox without dismissing the toast, then click the toast.

Whether and how notification-helper takes part depends on the case; check the log of each run.
