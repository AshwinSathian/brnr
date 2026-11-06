/**
 * "Tell me when they join" (O6, UX-14). ponytail: works only while this tab is alive. There is
 * no push (deleted in Phase 2); a per-seat push subscription would be the upgrade.
 */
export type NotifyState = "unsupported" | "off" | "on" | "blocked";

export function initialNotifyState(): NotifyState {
  if (typeof Notification === "undefined") return "unsupported";
  return Notification.permission === "denied" ? "blocked" : "off";
}

export async function askToNotify(): Promise<NotifyState> {
  const p = Notification.permission === "granted" ? "granted" : await Notification.requestPermission();
  // "default" is a dismissed prompt: ask again next time.
  return p === "granted" ? "on" : p === "denied" ? "blocked" : "off";
}

const TITLE = "Your contact joined";
const TAG = "brnr-joined";
/** The page-made notification, when there was no active service worker to show it. */
let shown: Notification | null = null;
const OPTIONS: NotificationOptions = { body: "Your chat is ready.", tag: TAG };

/** Only while the tab is out of sight: a visible tab has the joined row. No code, no names. */
export async function alertJoined(): Promise<void> {
  if (document.visibilityState === "visible") return;
  await navigator.setAppBadge?.(1).catch(() => undefined);
  try {
    // Android Chrome shows page notifications only through the service worker.
    // public/sw-notify.js focuses this tab on a click.
    const reg = await navigator.serviceWorker?.getRegistration();
    if (reg?.active) return await reg.showNotification(TITLE, OPTIONS);
    shown = new Notification(TITLE, OPTIONS);
    shown.onclick = () => window.focus();
  } catch {
    // Permission revoked since the opt-in: nothing to show.
  }
}

/** Back in the tab, or the chat is over: nothing about it stays on the lock screen or the icon. */
export function clearJoinAlert(): void {
  shown?.close();
  shown = null;
  void navigator.clearAppBadge?.().catch(() => undefined);
  void navigator.serviceWorker
    ?.getRegistration()
    .then((reg) => reg?.getNotifications({ tag: TAG }))
    .then((ns) => ns?.forEach((n) => n.close()))
    .catch(() => undefined);
}
