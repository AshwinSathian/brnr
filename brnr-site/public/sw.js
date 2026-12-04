// Removes the BRNR app's old service worker from brnr.ashwinsathian.com, now that the app lives
// at chat.brnr.ashwinsathian.com (docs/plans/brand-site/SPEC.md, "The old app's service
// worker"). A returning visitor's browser checks /sw.js, installs this, and it clears the old
// app's caches, unregisters, and reloads each open tab so it shows the site. A tab loaded at /chat
// is left running; a tab the app moved to /chat with the history API is reloaded, because
// Client.url is the URL a tab loaded with (PLAN.md Log, 2026-12-04). The site never
// registers a worker itself. Keep this file until at least 2027-06 (MAINTENANCE.md).
self.addEventListener("install", () => self.skipWaiting());

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      const tabs = await self.clients.matchAll({ type: "window" });
      await Promise.all((await caches.keys()).map((key) => caches.delete(key)));
      await self.registration.unregister();
      await Promise.all(
        tabs.filter((tab) => !new URL(tab.url).pathname.startsWith("/chat")).map((tab) => tab.navigate(tab.url)),
      );
    })(),
  );
});
