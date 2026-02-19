import Constants from "expo-constants";
import { Platform } from "react-native";

type NotificationPermissionStatus = "granted" | "denied" | "undetermined" | "unknown";
type NotificationsModule = typeof import("expo-notifications");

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

export function notificationsSupportedInCurrentRuntime(): boolean {
  // Expo Go no longer supports remote push notifications on Android.
  return Constants.appOwnership !== "expo";
}

async function loadNotificationsModule(): Promise<NotificationsModule | null> {
  if (!notificationsSupportedInCurrentRuntime()) return null;
  try {
    return await import("expo-notifications");
  } catch {
    return null;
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
