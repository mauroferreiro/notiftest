# Quick version (branch `quick`)

The test page hosted on Quick (`https://<site>.quick.mozilla.cloud/`), readable only by Mozilla staff behind SSO. There is no public option. Any staff member can overwrite a site, so the source stays in git.

It needs no server: `sources/site/` is plain static files. Pushes are sent by the browser itself.

## How push works here
- Press **Configure** in Firefox (receiver): it makes the VAPID key pair, subscribes `sw.js` and `ff/sw-empty.js`, and copies a **pairing code** to the clipboard by itself. If the browser refuses the automatic copy, use the Copy button.
- Press **Configure** in the sending browser (Edge...): it reads the code from the clipboard (the browser asks once to allow clipboard access), pairs, and clears the clipboard. It keeps the key in IndexedDB as a non-extractable key, and posts the encrypted push straight to the push service (`webpush.js`: VAPID + aes128gcm on WebCrypto). "Paste the code by hand" is the fallback if clipboard access is denied.
- Nothing is stored in Quick: no `quick.data`, no key, no subscription. The code only travels through your clipboard. Windows clipboard history (Win+V) may keep a copy of it: clear it if it is on.
- Repeat both Configure presses (Firefox first) when you change the sender browser, clear the site data, or get a 400/403/404/410 from the push service.

## Deploy
Needs `gcloud auth login` and the `quick` binary (see the Quick docs). From the repo root:
```
quick deploy sources/site <your-prefix>-notiftest
```
The local version leaves a `sources/site/push/config.json` (ignored by git) that the hosted page does not use. It is harmless (a public key), but `QUICK_EXCLUDE="push[\\/]"` skips it (the regex must accept `\`, the Windows separator: plain `push/` did not match there). Use a prefix of your own in the site name: the namespace is open to all staff.

## Not available here
The "Notification helper" panel of the local version (`notiftest start`) reads processes on your machine, so the hosted page cannot show it.

## Tests
```
node --test sources/tools/test/webpush.test.mjs
```
Checks `webpush.js` against an independent RFC 8291 receiver (decryption, VAPID JWT, pairing code).
