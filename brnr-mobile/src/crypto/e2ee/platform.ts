/**
 * Production storage for MobileKeyStore: expo-file-system for session and device files,
 * expo-secure-store for keys. Every SecureStore item is WHEN_UNLOCKED_THIS_DEVICE_ONLY, so a
 * keychain backup or migration cannot carry it to another device (plan §8.3, F-14).
 */
import { Directory, File, Paths } from "expo-file-system";
import { Platform } from "react-native";
import * as SecureStore from "expo-secure-store";
import { excludeFromBackup } from "../../../modules/backup-exclusion";
import type { FileApi, SecretApi } from "./store";

const SECURE_OPTS: SecureStore.SecureStoreOptions = {
  keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
};

/** True when the session directory was confirmed excluded from iOS backups (always true on Android). */
export let backupExcluded = false;

export function expoFiles(): FileApi {
  const dir = new Directory(Paths.document, "brnr-e2ee");
  if (!dir.exists) dir.create({ intermediates: true, idempotent: true });
  backupExcluded = Platform.OS !== "ios" || excludeFromBackup(dir.uri);
  // SPEC §19.8: session state must never come back from a backup. A release iOS build that
  // cannot set the flag refuses to store sessions at all (dev builds and Expo Go only warn).
  if (!backupExcluded) {
    if (!__DEV__) throw new Error("E2EE_BACKUP_EXCLUSION_FAILED");
    console.warn("[e2ee] session directory is not excluded from backups");
  }
  return {
    async read(name) {
      const f = new File(dir, name);
      return f.exists ? await f.bytes() : null;
    },
    async write(name, bytes) {
      const f = new File(dir, name);
      if (!f.exists) f.create();
      f.write(bytes);
    },
    async remove(name) {
      const f = new File(dir, name);
      if (f.exists) f.delete();
    },
    async list() {
      return dir
        .list()
        .filter((e): e is File => e instanceof File)
        .map((f) => f.name);
    },
  };
}

export const expoSecrets: SecretApi = {
  get: (key) => SecureStore.getItemAsync(key, SECURE_OPTS),
  set: (key, value) => SecureStore.setItemAsync(key, value, SECURE_OPTS),
  remove: (key) => SecureStore.deleteItemAsync(key, SECURE_OPTS),
};
