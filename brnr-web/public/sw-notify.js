// Imported by the generated service worker. A click on the join notification brings the BRNR
// tab forward (O6). A contact-link push carries no payload (docs/plans/drops): it shows a fixed
// notice, and a click on it opens /links, where the knock is taken and opened. No message content
// or sender is ever in a notification.
self.addEventListener("push", (event) => {
  event.waitUntil(
    self.registration.showNotification("Someone wants to chat", {
      body: "Open BRNR to see who knocked on your contact link.",
      tag: "brnr-knock",
      icon: "/icons/icon-192.png",
    }),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const knock = event.notification.tag === "brnr-knock";
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((tabs) => {
      if (knock) {
        const links = tabs.find((c) => new URL(c.url).pathname === "/links");
        return links ? links.focus() : self.clients.openWindow("/links");
      }
      const tab = tabs.find((c) => new URL(c.url).pathname === "/chat") ?? tabs[0];
      return tab ? tab.focus() : self.clients.openWindow("/");
    }),
  );
});
