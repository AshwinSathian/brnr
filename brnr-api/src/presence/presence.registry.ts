import { Injectable } from '@nestjs/common';
import type { ChatRosterEntry } from './chat-roster.repo';
import { ChatRosterRepo } from './chat-roster.repo';

type PresenceBinding = {
  socketId: string;
  chatId: string;
  participantId: string;
};

function participantKey(chatId: string, participantId: string): string {
  return `${chatId}:${participantId}`;
}

@Injectable()
export class PresenceRegistry {
  private readonly socketsByChat = new Map<string, Set<string>>();
  private readonly socketsByParticipant = new Map<string, Set<string>>();
  private readonly bindingBySocket = new Map<string, PresenceBinding>();

  constructor(private readonly roster: ChatRosterRepo) {}

  register(binding: PresenceBinding): void {
    this.bindingBySocket.set(binding.socketId, binding);

    const chatSet = this.socketsByChat.get(binding.chatId) ?? new Set<string>();
    chatSet.add(binding.socketId);
    this.socketsByChat.set(binding.chatId, chatSet);

    const pKey = participantKey(binding.chatId, binding.participantId);
    const participantSet =
      this.socketsByParticipant.get(pKey) ?? new Set<string>();
    participantSet.add(binding.socketId);
    this.socketsByParticipant.set(pKey, participantSet);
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

    const pKey = participantKey(binding.chatId, binding.participantId);
    const participantSet = this.socketsByParticipant.get(pKey);
    if (participantSet) {
      participantSet.delete(socketId);
      if (participantSet.size === 0) {
        this.socketsByParticipant.delete(pKey);
        void this.roster.markOffline(
          binding.chatId,
          binding.participantId,
          Date.now(),
        );
      }
    }
  }

  isParticipantOnline(chatId: string, participantId: string): boolean {
    const set = this.socketsByParticipant.get(
      participantKey(chatId, participantId),
    );
    return Boolean(set && set.size > 0);
  }

  getSocketIdsForParticipant(chatId: string, participantId: string): string[] {
    return Array.from(
      this.socketsByParticipant.get(participantKey(chatId, participantId)) ??
        [],
    );
  }

  async getOfflineTargets(
    chatId: string,
    excludeParticipantId: string,
  ): Promise<Array<ChatRosterEntry>> {
    const roster = await this.roster.list(chatId);
    return roster.filter(
      (t) =>
        t.participantId !== excludeParticipantId &&
        !this.isParticipantOnline(chatId, t.participantId),
    );
  }
}
