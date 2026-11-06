// Imported by the generated service worker: a click on the join notification brings the
// BRNR tab forward (O6). No message content is ever in a notification.
self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((tabs) => {
      const tab = tabs.find((c) => new URL(c.url).pathname === "/chat") ?? tabs[0];
      return tab ? tab.focus() : self.clients.openWindow("/");
    }),
  );
});
