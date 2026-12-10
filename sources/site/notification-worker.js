// Dedicated worker: shows a notification on request and reports the outcome to the page.
self.onmessage = e => {
  const { title, options } = e.data;
  try {
    const notification = new Notification(title, options);
    notification.onshow = () => self.postMessage({ type: "shown", title });
    notification.onclick = () => self.postMessage({ type: "click", title, message: "click event received by the WORKER" });
    notification.onerror =() => self.postMessage({ type: "error", title, message: "notification error event" });
  } catch (err) {
    self.postMessage({ type: "error", title, message: `${err.name}: ${err.message}` });
  }
};
