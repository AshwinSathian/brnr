/**
 * Web Push for contact links (docs/plans/drops/PLAN.md). Pushes carry nothing: the service worker
 * (public/sw-notify.js) shows a fixed notice and opens /links. One subscription per browser,
 * registered on each of its contact links. iOS allows push only to an app on the Home Screen.
 */
import { pushKey } from "../api/drops";

export type PushState = "unsupported" | "off" | "on" | "blocked";

const supported = () => "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;

function keyBytes(b64u: string): Uint8Array<ArrayBuffer> {
  const b64 = b64u.replace(/-/g, "+").replace(/_/g, "/");
  const bin = atob(b64 + "=".repeat((4 - (b64.length % 4)) % 4));
  const out = new Uint8Array(new ArrayBuffer(bin.length));
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export async function pushState(): Promise<PushState> {
  if (!supported()) return "unsupported";
  if (Notification.permission === "denied") return "blocked";
  const reg = await navigator.serviceWorker.getRegistration();
  return (await reg?.pushManager.getSubscription()) ? "on" : "off";
}

/** This browser's push endpoint, asking for permission first; null when refused or unavailable. */
export async function subscribe(): Promise<string | null> {
  if (!supported()) return null;
  const key = await pushKey();
  if (!key || (await Notification.requestPermission()) !== "granted") return null;
  const reg = await navigator.serviceWorker.ready;
  const sub = (await reg.pushManager.getSubscription()) ?? (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(key) }));
  return sub.endpoint;
}

/** The current endpoint without asking anything, or null. */
export async function currentEndpoint(): Promise<string | null> {
  if (!supported()) return null;
  const reg = await navigator.serviceWorker.getRegistration();
  return (await reg?.pushManager.getSubscription())?.endpoint ?? null;
}

/** Ends this browser's subscription; returns the endpoint it had, for the links to forget. */
export async function unsubscribe(): Promise<string | null> {
  const reg = supported() ? await navigator.serviceWorker.getRegistration() : undefined;
  const sub = await reg?.pushManager.getSubscription();
  if (!sub) return null;
  await sub.unsubscribe();
  return sub.endpoint;
}
