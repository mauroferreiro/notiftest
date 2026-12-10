// Service worker (scope /ff/) with NO notificationclick listener (on purpose). It only has a push handler, so a push can
// show a notification here and the click on it reaches a worker that does not handle it.
self.addEventListener("install", () => self.skipWaiting());

const channel = new BroadcastChannel("notiftest");

self.addEventListener("push", event => {
  let msg = {};
  try { msg = event.data ? event.data.json() : {}; } catch { msg = { body: event.data.text() }; }
  channel.postMessage(`ff/sw-empty.js: push received (title: "${msg.title ?? "Push"}")`);
  const options = { body: msg.body ?? "" };
  if (msg.data) options.data = msg.data;
  event.waitUntil(self.registration.showNotification(msg.title ?? "Push", options));
});
