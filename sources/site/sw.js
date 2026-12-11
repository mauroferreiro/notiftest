// Service worker with a notificationclick handler (scope /): opens the page stored in notification.data when the toast is clicked.
// Activate immediately so edits to this file apply on the next reload, without closing every tab.
self.addEventListener("install", () => self.skipWaiting());

const channel = new BroadcastChannel("notiftest");

// Web Push (sent from /push/): show a persistent notification; the click is handled below with data as the URL.
self.addEventListener("push", event => {
  let msg = {};
  try { msg = event.data ? event.data.json() : {}; } catch { msg = { body: event.data.text() }; }
  channel.postMessage(`Push received, showing notification (title: "${msg.title ?? "Push"}", body: "${msg.body ?? ""}")`);
  const options = { body: msg.body ?? "" };
  if (msg.data) options.data = msg.data;
  event.waitUntil(self.registration.showNotification(msg.title ?? "Push", options));
});

// The user dismissed the toast without clicking it: it is gone from the store too.
self.addEventListener("notificationclose", event => {
  channel.postMessage(`notificationclose received (title: "${event.notification.title}")`);
});

self.addEventListener("notificationclick", event => {
  channel.postMessage(`notificationclick received (action: "${event.action}", data: ${event.notification.data ?? "(none)"})`);
  event.notification.close();
  if (event.notification.data) {
    event.waitUntil(self.clients.openWindow(event.notification.data));
  }
});
