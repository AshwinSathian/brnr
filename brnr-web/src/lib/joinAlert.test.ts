import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { alertJoined, askToNotify, clearJoinAlert, initialNotifyState } from "./joinAlert";

const shown: Array<[string, NotificationOptions | undefined]> = [];
class FakeNotification {
  static permission: NotificationPermission = "default";
  static requestPermission = vi.fn(() => Promise.resolve<NotificationPermission>("granted"));
  onclick: (() => void) | null = null;
  close = vi.fn();
  constructor(title: string, opts?: NotificationOptions) {
    shown.push([title, opts]);
  }
}
const badge = { set: vi.fn(() => Promise.resolve(undefined)), clear: vi.fn(() => Promise.resolve(undefined)) };
let visibility = "hidden";

beforeEach(() => {
  shown.length = 0;
  FakeNotification.permission = "default";
  vi.stubGlobal("Notification", FakeNotification);
  vi.stubGlobal("document", { get visibilityState() { return visibility; } });
  vi.stubGlobal("navigator", { setAppBadge: badge.set, clearAppBadge: badge.clear });
  vi.stubGlobal("window", { focus: vi.fn() });
  visibility = "hidden";
  badge.set.mockClear();
});
afterEach(() => vi.unstubAllGlobals());

describe("join alert (O6)", () => {
  it("is opt-in: off until asked, blocked when the site was denied, absent without the API", () => {
    expect(initialNotifyState()).toBe("off");
    FakeNotification.permission = "denied";
    expect(initialNotifyState()).toBe("blocked");
    vi.stubGlobal("Notification", undefined);
    expect(initialNotifyState()).toBe("unsupported");
  });

  it("asks for permission once and reports the answer", async () => {
    expect(await askToNotify()).toBe("on");
    FakeNotification.requestPermission.mockResolvedValueOnce("denied");
    expect(await askToNotify()).toBe("blocked");
    FakeNotification.requestPermission.mockResolvedValueOnce("default");
    expect(await askToNotify()).toBe("off");
    FakeNotification.permission = "granted";
    FakeNotification.requestPermission.mockClear();
    expect(await askToNotify()).toBe("on");
    expect(FakeNotification.requestPermission).not.toHaveBeenCalled();
  });

  it("notifies and badges only while the tab is hidden, with no code in it", async () => {
    await alertJoined();
    expect(shown).toEqual([["Your contact joined", { body: "Your chat is ready.", tag: "brnr-joined" }]]);
    expect(badge.set).toHaveBeenCalledWith(1);
    visibility = "visible";
    await alertJoined();
    expect(shown).toHaveLength(1);
    clearJoinAlert();
    expect(badge.clear).toHaveBeenCalled();
  });

  it("goes through the service worker when there is one", async () => {
    const showNotification = vi.fn(() => Promise.resolve(undefined));
    vi.stubGlobal("navigator", { serviceWorker: { getRegistration: () => Promise.resolve({ active: {}, showNotification }) } });
    await alertJoined();
    expect(showNotification).toHaveBeenCalledWith("Your contact joined", expect.objectContaining({ tag: "brnr-joined" }));
    expect(shown).toEqual([]);
  });

  it("clearing closes our shown notifications and the badge", async () => {
    const close = vi.fn();
    const getNotifications = vi.fn(() => Promise.resolve([{ close }]));
    vi.stubGlobal("navigator", { clearAppBadge: badge.clear, serviceWorker: { getRegistration: () => Promise.resolve({ getNotifications }) } });
    clearJoinAlert();
    await new Promise((r) => setTimeout(r, 0));
    expect(getNotifications).toHaveBeenCalledWith({ tag: "brnr-joined" });
    expect(close).toHaveBeenCalled();
  });
});
