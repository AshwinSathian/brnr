import type { DeviceKeyBundleV1, DevicePlatform } from '@brnr/contracts';
import { Injectable } from '@nestjs/common';

export type ChatRosterEntry = {
  userId: string;
  deviceId: string;
  platform: DevicePlatform;
  e2eeDeviceBundle?: DeviceKeyBundleV1;
};

function rosterKey(userId: string, deviceId: string): string {
  return `${userId}:${deviceId}`;
}

@Injectable()
export class ChatRosterRepo {
  private readonly byChat = new Map<string, Map<string, ChatRosterEntry>>();

  upsert(chatId: string, entry: ChatRosterEntry): void {
    const map = this.byChat.get(chatId) ?? new Map<string, ChatRosterEntry>();
    map.set(rosterKey(entry.userId, entry.deviceId), entry);
    this.byChat.set(chatId, map);
  }

  list(chatId: string): ChatRosterEntry[] {
    return Array.from(this.byChat.get(chatId)?.values() ?? []);
  }
}
