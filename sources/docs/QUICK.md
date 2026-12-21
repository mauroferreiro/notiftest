# Quick version (branch `quick`)

The test page hosted on Quick (`https://<site>.quick.mozilla.cloud/`), readable only by Mozilla staff behind SSO. There is no public option. Any staff member can overwrite a site, so the source stays in git.

It needs no server: `sources/site/` is plain static files. Pushes are sent by the browser itself.

## How push works here
- The same **Configure** button does everything, in every browser. Press it in Firefox first (receiver): it makes the VAPID key pair, subscribes `sw.js` and `ff/sw-empty.js`, and copies a **pairing code** to the clipboard by itself. A message at the bottom of the page says it was copied (or that the copy failed: press Configure again).
- Then press **Configure** in the sending browser (Edge...): it reads the code from the clipboard (the browser asks once to allow clipboard access), pairs, clears the clipboard, and says so. If the clipboard is empty or has no code, the message says to press Configure in Firefox first. It keeps the key in IndexedDB as a non-extractable key, and posts the encrypted push straight to the push service (`webpush.js`: VAPID + aes128gcm on WebCrypto). If the browser denies clipboard access, the message says to allow it for the site and press Configure again.
- Nothing is stored in Quick: no `quick.data`, no key, no subscription. The code only travels through your clipboard. Windows clipboard history (Win+V) may keep a copy of it: clear it if it is on.
- **Copy command** (next to the two push buttons) copies a command that sends the same push from a terminal, in any browser that is paired: PowerShell on Windows, a POSIX shell elsewhere. The page encrypts and signs the push, and the command only posts it with `curl` (`pushcommand.js`), so it needs no node, no repo and runs from any folder. It carries that push's body and a VAPID token that expires in 12 h, not the key. The Delay field becomes a wait before the post.
- Repeat both Configure presses (Firefox first) when you change the sender browser, clear the site data, or get a 400/403/404/410 from the push service.

## Deploy
Needs `gcloud auth login` and the `quick` binary (see the Quick docs). From the repo root:
```
quick deploy sources/site <your-prefix>-notiftest
```
The local version leaves a `sources/site/push/config.json` (ignored by git) that the hosted page does not use. It is harmless (a public key), but `QUICK_EXCLUDE="push[\\/]"` skips it (the regex must accept `\`, the Windows separator: plain `push/` did not match there). Use a prefix of your own in the site name: the namespace is open to all staff.

To test notifications from several origins, deploy the same folder also to `<name>-b`, `<name>-c` and `<name>-d`. The page shows links to the four sites. Each one is a separate origin, so it needs its own Configure: permission, service workers and push pairing.

When you change `webpush.js`, raise the `?v=` in its `import` in `index.html`. Browsers cache the module, and an old copy next to a new `index.html` fails with "does not provide an export named ...".

## Tests
```
node --test sources/tools/test/webpush.test.mjs
```
Checks `webpush.js` against an independent RFC 8291 receiver (decryption, VAPID JWT, pairing code).
