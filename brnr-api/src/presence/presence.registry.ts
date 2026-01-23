import { Injectable } from '@nestjs/common';
import type { ChatRosterEntry } from './chat-roster.repo';
import { ChatRosterRepo } from './chat-roster.repo';

type PresenceBinding = {
  socketId: string;
  chatId: string;
  userId: string;
  deviceId: string;
};

function deviceKey(chatId: string, userId: string, deviceId: string): string {
  return `${chatId}:${userId}:${deviceId}`;
}

@Injectable()
export class PresenceRegistry {
  private readonly socketsByChat = new Map<string, Set<string>>();
  private readonly socketsByDevice = new Map<string, Set<string>>();
  private readonly bindingBySocket = new Map<string, PresenceBinding>();

  constructor(private readonly roster: ChatRosterRepo) {}

  register(binding: PresenceBinding): void {
    this.bindingBySocket.set(binding.socketId, binding);

    const chatSet = this.socketsByChat.get(binding.chatId) ?? new Set<string>();
    chatSet.add(binding.socketId);
    this.socketsByChat.set(binding.chatId, chatSet);

    const dKey = deviceKey(binding.chatId, binding.userId, binding.deviceId);
    const devSet = this.socketsByDevice.get(dKey) ?? new Set<string>();
    devSet.add(binding.socketId);
    this.socketsByDevice.set(dKey, devSet);
  }

  unregisterSocket(socketId: string): void {
    const binding = this.bindingBySocket.get(socketId);
    if (!binding) return;

    this.bindingBySocket.delete(socketId);

    const chatSet = this.socketsByChat.get(binding.chatId);
    if (chatSet) {
      chatSet.delete(socketId);
      if (chatSet.size === 0) this.socketsByChat.delete(binding.chatId);
    }

    const dKey = deviceKey(binding.chatId, binding.userId, binding.deviceId);
    const devSet = this.socketsByDevice.get(dKey);
    if (devSet) {
      devSet.delete(socketId);
      if (devSet.size === 0) this.socketsByDevice.delete(dKey);
    }
  }

  isDeviceOnline(chatId: string, userId: string, deviceId: string): boolean {
    const set = this.socketsByDevice.get(deviceKey(chatId, userId, deviceId));
    return Boolean(set && set.size > 0);
  }

  getOfflineTargets(
    chatId: string,
    excludeDeviceId: string,
  ): Array<ChatRosterEntry> {
    const roster = this.roster.list(chatId);
    return roster.filter(
      (t) =>
        t.deviceId !== excludeDeviceId &&
        !this.isDeviceOnline(chatId, t.userId, t.deviceId),
    );
  }
}
