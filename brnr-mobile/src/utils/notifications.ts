import Constants from "expo-constants";
import * as SecureStore from "expo-secure-store";
import { Platform } from "react-native";
import { SECURESTORE_KEYS } from "../state/session";

type NotificationPermissionStatus = "granted" | "denied" | "undetermined" | "unknown";
type NotificationsModule = typeof import("expo-notifications");
type WakePayload = Readonly<{
  type: "wake_v1";
  wakeToken: string;
}>;

type NotificationSubscription = {
  remove: () => void;
};

const WAKE_ALLOWED_KEYS = new Set(["type", "wakeToken"]);

function readStatus(value: unknown): NotificationPermissionStatus {
  if (value === "granted") return "granted";
  if (value === "denied") return "denied";
  if (value === "undetermined") return "undetermined";
  return "unknown";
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null;
}

function readString(v: unknown): string | null {
  return typeof v === "string" && v.length > 0 ? v : null;
}

function parseWakePayload(raw: unknown): WakePayload | null {
  if (!isRecord(raw)) return null;

  const type = readString(raw.type);
  if (type !== "wake_v1") return null;

  const wakeToken = readString(raw.wakeToken);
  if (!wakeToken) return null;

  const isDev = typeof __DEV__ !== "undefined" && __DEV__;
  if (isDev) {
    const unexpected = Object.keys(raw)
      .filter((key) => !WAKE_ALLOWED_KEYS.has(key))
      .sort();
    if (unexpected.length > 0) {
      console.warn("[push] rejected wake_v1 payload with unexpected keys");
      return null;
    }
  }

  return { type: "wake_v1", wakeToken };
}

async function getStoredWakeToken(): Promise<string | null> {
  try {
    return await SecureStore.getItemAsync(SECURESTORE_KEYS.wakeToken);
  } catch {
    return null;
  }
}

export function notificationsSupportedInCurrentRuntime(): boolean {
  // Expo Go no longer supports remote push notifications on Android.
  return Constants.appOwnership !== "expo";
}

async function loadNotificationsModule(): Promise<NotificationsModule | null> {
  if (!notificationsSupportedInCurrentRuntime()) return null;
  try {
    return await import("expo-notifications");
  } catch {
    try {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      return require("expo-notifications") as NotificationsModule;
    } catch {
      return null;
    }
  }
}

export async function getNotificationPermissionStatus(): Promise<NotificationPermissionStatus> {
  const notifications = await loadNotificationsModule();
  if (!notifications) return "unknown";
  try {
    const perms = await notifications.getPermissionsAsync();
    return readStatus(perms.status);
  } catch {
    return "unknown";
  }
}

export async function requestNotificationPermissionStatus(): Promise<NotificationPermissionStatus> {
  const notifications = await loadNotificationsModule();
  if (!notifications) return "unknown";
  try {
    const updated = await notifications.requestPermissionsAsync();
    return readStatus(updated.status);
  } catch {
    return "unknown";
  }
}

export async function getNativePushToken(): Promise<string | null> {
  const notifications = await loadNotificationsModule();
  if (!notifications) return null;

  try {
    const perms = await notifications.getPermissionsAsync();
    const finalPerm = perms.granted
      ? perms
      : await notifications.requestPermissionsAsync();
    if (!finalPerm.granted) return null;

    if (Platform.OS === "android") {
      await notifications.setNotificationChannelAsync("default", {
        name: "default",
        importance: notifications.AndroidImportance.DEFAULT,
      });
    }

    const token = await notifications.getDevicePushTokenAsync();
    const tokenObj = isRecord(token) ? token : null;
    const data = tokenObj ? tokenObj.data : null;
    return readString(data);
  } catch {
    return null;
  }
}

export async function persistWakeToken(token: string): Promise<void> {
  if (token.length === 0) return;
  try {
    await SecureStore.setItemAsync(SECURESTORE_KEYS.wakeToken, token);
  } catch {
    // best effort only
  }
}

export async function registerWakePushHandler(
  onWake: () => void,
): Promise<() => void> {
  const notifications = await loadNotificationsModule();
  if (!notifications) return () => {};

  const handleData = (raw: unknown): void => {
    void (async () => {
      const payload = parseWakePayload(raw);
      if (!payload) return;

      const expectedWakeToken = await getStoredWakeToken();
      if (!expectedWakeToken) return;
      if (payload.wakeToken !== expectedWakeToken) return;

      onWake();
    })();
  };

  const receivedSub = notifications.addNotificationReceivedListener((evt) => {
    const data = evt.request.content.data;
    handleData(data);
  });

  const responseSub = notifications.addNotificationResponseReceivedListener(
    (evt) => {
      const data = evt.notification.request.content.data;
      handleData(data);
    },
  );

  return () => {
    (receivedSub as NotificationSubscription).remove();
    (responseSub as NotificationSubscription).remove();
  };
}
