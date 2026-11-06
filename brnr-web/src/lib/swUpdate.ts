/**
 * One path into a new service worker, shared by the update banner and the
 * CLIENT_OUTDATED recovery. `updateSW(true)` (vite-plugin-pwa) tells the
 * waiting worker to skip waiting and reloads only once it controls the page;
 * reloading before that brings the old worker (and old asset URLs) back.
 */
type UpdateSW = (reloadPage?: boolean) => Promise<void>;

let updateSW: UpdateSW | null = null;

export function registerServiceWorker(): void {
  if (!import.meta.env.PROD) return;
  import("virtual:pwa-register")
    .then(({ registerSW }) => {
      updateSW = registerSW({
        onNeedRefresh() {
          window.dispatchEvent(new CustomEvent("pwa-update-available"));
        },
        onRegisteredSW(_url, registration) {
          if (!registration) return;
          setInterval(() => void registration.update().catch(() => undefined), 60 * 60 * 1000);
        },
        onRegisterError(err) {
          console.warn("[SW] Registration error:", err);
        },
      });
    })
    .catch((err: unknown) => console.warn("[SW] Could not load virtual:pwa-register:", err));
}

/** Banner "Reload": activate the waiting worker, then reload under it. */
export function applyUpdate(): void {
  // vite-plugin-pwa reloads on "controlling" only when the page already had a
  // worker at registration, so a first-visit tab would never reload: do it here.
  navigator.serviceWorker?.addEventListener("controllerchange", () => window.location.reload(), { once: true });
  setTimeout(() => window.location.reload(), 6_000);
  if (updateSW) void updateSW(true);
  else window.location.reload();
}

/**
 * The server says this client is too old: look for a new worker (it may
 * still be installing), activate it, reload. The timeout reloads anyway, so
 * a missing or broken worker can't leave the page stuck.
 */
export function updateAndReload(): void {
  navigator.serviceWorker?.addEventListener("controllerchange", () => window.location.reload(), { once: true });
  setTimeout(() => window.location.reload(), 6_000);
  const sw = navigator.serviceWorker;
  if (!sw || !updateSW) return;
  void sw.getRegistration().then(async (r) => {
    if (!r) return;
    await r.update().catch(() => undefined);
    const next = r.installing ?? r.waiting;
    if (next && next.state !== "installed") {
      await new Promise<void>((done) =>
        next.addEventListener("statechange", () => next.state === "installed" && done()),
      );
    }
    if (r.waiting) await updateSW?.(true);
  });
}
