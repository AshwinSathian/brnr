import type {
  ChatParticipantPayload,
  DevicePlatform,
  ParticipantId,
} from '@brnr/contracts';
import { MESSAGE_TTL_SEC } from '@brnr/contracts';
import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Env } from '../config/env.schema';
import { RedisService } from '../redis/redis.service';

export type ChatRosterEntry = {
  participantId: ParticipantId;
  joinedAt: number;
  lastSeenAt?: number;
  e2eeBundleAvailable: boolean;
  userId: string;
  deviceId: string;
  platform: DevicePlatform;
  /** Chat-scoped display nickname the participant set for themselves. No crypto role. */
  nickname?: string;
};

function rosterKey(
  prefix: string,
  chatId: string,
  participantId: string,
): string {
  return `${prefix}roster:${chatId}:${participantId}`;
}

function rosterIndexKey(prefix: string, chatId: string): string {
  return `${prefix}roster:${chatId}:__index`;
}

@Injectable()
export class ChatRosterRepo {
  constructor(
    private readonly redis: RedisService,
    private readonly config: ConfigService<Env, true>,
  ) {}

  private prefix(): string {
    return this.config.get('REDIS_KEY_PREFIX', { infer: true });
  }

  async upsert(chatId: string, entry: ChatRosterEntry): Promise<void> {
    const prefix = this.prefix();
    const key = rosterKey(prefix, chatId, entry.participantId);

    const existing = await this.redis.getJson<ChatRosterEntry>(key);
    const stored: ChatRosterEntry = {
      ...entry,
      joinedAt: existing?.joinedAt ?? entry.joinedAt,
      lastSeenAt: undefined,
      // A (re)join upsert never carries a nickname — preserve whatever this
      // participant previously set for this chat rather than clobbering it.
      nickname: entry.nickname ?? existing?.nickname,
    };

    await this.redis.setJsonEx(key, MESSAGE_TTL_SEC, stored);

    // Track the set of participantIds for this chat so we can list them.
    const indexKey = rosterIndexKey(prefix, chatId);
    const indexRaw = await this.redis.get(indexKey);
    const index: string[] = indexRaw ? (JSON.parse(indexRaw) as string[]) : [];
    if (!index.includes(entry.participantId)) {
      index.push(entry.participantId);
      await this.redis.set(indexKey, JSON.stringify(index), {
        ex: MESSAGE_TTL_SEC,
      });
    } else {
      // Refresh on every (re)join: clients delete sessions with peers missing from the
      // roster, so an index that expires under a long-lived chat would end its sessions.
      await this.redis.expire(indexKey, MESSAGE_TTL_SEC);
    }
  }

  async getByParticipantId(
    chatId: string,
    participantId: ParticipantId,
  ): Promise<ChatRosterEntry | null> {
    const prefix = this.prefix();
    return this.redis.getJson<ChatRosterEntry>(
      rosterKey(prefix, chatId, participantId),
    );
  }

  /**
   * Sets (or clears, with an empty string) a participant's chat-scoped
   * nickname. No-ops if the participant isn't in the roster — a nickname
   * can't be set for a participant who was never in the chat, and this
   * should be unreachable in practice since the gateway only accepts
   * chat:set_nickname from an already-hello'd, already-upserted client.
   */
  async setNickname(
    chatId: string,
    participantId: ParticipantId,
    nickname: string,
  ): Promise<void> {
    const prefix = this.prefix();
    const key = rosterKey(prefix, chatId, participantId);
    const existing = await this.redis.getJson<ChatRosterEntry>(key);
    if (!existing) return;
    await this.redis.setJsonEx(key, MESSAGE_TTL_SEC, {
      ...existing,
      nickname,
    });
  }

  async markOffline(
    chatId: string,
    participantId: ParticipantId,
    lastSeenAt: number,
  ): Promise<void> {
    const prefix = this.prefix();
    const key = rosterKey(prefix, chatId, participantId);
    const entry = await this.redis.getJson<ChatRosterEntry>(key);
    if (!entry) return;
    await this.redis.setJsonEx(key, MESSAGE_TTL_SEC, { ...entry, lastSeenAt });
  }

  async list(chatId: string): Promise<ChatRosterEntry[]> {
    const prefix = this.prefix();
    const indexKey = rosterIndexKey(prefix, chatId);
    const indexRaw = await this.redis.get(indexKey);
    if (!indexRaw) return [];

    const ids = JSON.parse(indexRaw) as string[];
    const entries = await Promise.all(
      ids.map((id) =>
        this.redis.getJson<ChatRosterEntry>(rosterKey(prefix, chatId, id)),
      ),
    );
    return entries.filter((e): e is ChatRosterEntry => e !== null);
  }

  async listPublic(chatId: string): Promise<ChatParticipantPayload[]> {
    const entries = await this.list(chatId);
    return entries.map((entry) => ({
      participantId: entry.participantId,
      joinedAt: entry.joinedAt,
      lastSeenAt: entry.lastSeenAt,
      e2eeBundleAvailable: entry.e2eeBundleAvailable,
      ...(entry.nickname ? { nickname: entry.nickname } : {}),
    }));
  }
}
