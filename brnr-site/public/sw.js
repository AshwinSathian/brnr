// Removes the BRNR app's old service worker from brnr.ashwinsathian.com, now that the app lives
// at chat.brnr.ashwinsathian.com (docs/plans/brand-site/SPEC.md, "The old app's service
// worker"). A returning visitor's browser checks /sw.js (the old app also asks every hour from
// each open tab), installs this, and it clears the old app's caches, unregisters, and reloads
// each open tab so it shows the site.
// A tab with a chat open is never reloaded: that would end the chat, whose keys live only in this
// origin. The old app holds the Web Lock "brnr-seat:<chatId>" for as long as a chat is open, and
// a lock names its holder's clientId. Firefox and WebKit report the same id as Client.id, so
// only that tab is spared. Chromium reports another identifier, so when a holder can't be
// matched to a tab, no tab is reloaded and each gets the site on its next navigation
// (PLAN.md Log, 2026-12-05). The site never registers a worker itself.
// Keep this file until at least 2027-06 (MAINTENANCE.md).
self.addEventListener("install", () => self.skipWaiting());

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      const tabs = await self.clients.matchAll({ type: "window" });
      const { held = [] } = (await self.navigator.locks?.query()) ?? {};
      const chats = new Set(held.filter((lock) => lock.name?.startsWith("brnr-seat:")).map((lock) => lock.clientId));
      const ids = new Set(tabs.map((tab) => tab.id));
      const unmatched = [...chats].some((id) => !ids.has(id));
      await Promise.all((await caches.keys()).map((key) => caches.delete(key)));
      await self.registration.unregister();
      if (unmatched) return;
      await Promise.all(tabs.filter((tab) => !chats.has(tab.id)).map((tab) => tab.navigate(tab.url)));
    })(),
  );
});
