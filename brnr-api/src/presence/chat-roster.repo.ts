import type {
  ChatParticipantPayload,
  DevicePlatform,
  ParticipantId,
} from '@brnr/contracts';
import { Injectable } from '@nestjs/common';

export type ChatRosterEntry = {
  participantId: ParticipantId;
  joinedAt: number;
  lastSeenAt?: number;
  e2eeBundleAvailable: boolean;
  userId: string;
  deviceId: string;
  platform: DevicePlatform;
};

@Injectable()
export class ChatRosterRepo {
  private readonly byChat = new Map<
    string,
    Map<ParticipantId, ChatRosterEntry>
  >();

  upsert(chatId: string, entry: ChatRosterEntry): void {
    const map =
      this.byChat.get(chatId) ?? new Map<ParticipantId, ChatRosterEntry>();
    const existing = map.get(entry.participantId);
    map.set(entry.participantId, {
      ...entry,
      joinedAt: existing?.joinedAt ?? entry.joinedAt,
      lastSeenAt: undefined,
    });
    this.byChat.set(chatId, map);
  }

  getByParticipantId(
    chatId: string,
    participantId: ParticipantId,
  ): ChatRosterEntry | null {
    return this.byChat.get(chatId)?.get(participantId) ?? null;
  }

  markOffline(
    chatId: string,
    participantId: ParticipantId,
    lastSeenAt: number,
  ): void {
    const entry = this.byChat.get(chatId)?.get(participantId);
    if (!entry) return;
    this.byChat.get(chatId)?.set(participantId, { ...entry, lastSeenAt });
  }

  list(chatId: string): ChatRosterEntry[] {
    return Array.from(this.byChat.get(chatId)?.values() ?? []);
  }

  listPublic(chatId: string): ChatParticipantPayload[] {
    return this.list(chatId).map((entry) => ({
      participantId: entry.participantId,
      joinedAt: entry.joinedAt,
      lastSeenAt: entry.lastSeenAt,
      e2eeBundleAvailable: entry.e2eeBundleAvailable,
    }));
  }
}
