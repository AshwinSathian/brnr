import { requireOptionalNativeModule } from "expo";

type BackupExclusion = { excludeFromBackup(uri: string): boolean };

const native = requireOptionalNativeModule<BackupExclusion>("BrnrBackupExclusion");

/**
 * Excludes a directory (and its contents) from device backups. Returns false when the native
 * module is missing (Expo Go, tests) or the flag could not be set.
 */
export function excludeFromBackup(uri: string): boolean {
  return native?.excludeFromBackup(uri) ?? false;
}
