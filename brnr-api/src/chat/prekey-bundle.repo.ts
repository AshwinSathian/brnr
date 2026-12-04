import type { ParticipantId, PublishedDeviceBundle } from '@brnr/contracts';
import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Env } from '../config/env.schema';
import { RedisService } from '../redis/redis.service';
import { e2ee } from './e2ee';

/** stored: first publish. same: an identical republish (no-op). conflict: another bundle holds the key. */
export type UpsertResult = 'stored' | 'same' | 'conflict';

type StoredPrekey = {
  bundle: PublishedDeviceBundle;
  createdAtMs: number;
};

function prekeyKey(
  prefix: string,
  chatId: string,
  participantId: string,
): string {
  return `${prefix}prekey:${chatId}:${participantId}`;
}

function waiterKey(prefix: string, chatId: string, target: string): string {
  return `${prefix}prekey_waiter:${chatId}:${target}`;
}

@Injectable()
export class PrekeyBundleRepo {
  constructor(
    private readonly redis: RedisService,
    private readonly config: ConfigService<Env, true>,
  ) {}

  private prefix(): string {
    return this.config.get('REDIS_KEY_PREFIX', { infer: true });
  }

  /**
   * First publish wins, and the key lives until `untilMs` (the chat's end): the prekey never
   * rotates, so a republish must be the same bundle (canonical JSON equal).
   */
  async upsert(
    chatId: string,
    participantId: ParticipantId,
    bundle: PublishedDeviceBundle,
    untilMs: number,
  ): Promise<UpsertResult> {
    const key = prekeyKey(this.prefix(), chatId, participantId);
    const stored: StoredPrekey = { bundle, createdAtMs: Date.now() };
    const set = await this.redis.raw.set(key, JSON.stringify(stored), {
      NX: true,
      PXAT: untilMs,
    });
    if (set === 'OK') return 'stored';
    const cur = await this.get(chatId, participantId);
    return cur && e2ee.canonicalJson(cur.bundle) === e2ee.canonicalJson(bundle)
      ? 'same'
      : 'conflict';
  }

  async get(
    chatId: string,
    participantId: ParticipantId,
  ): Promise<{ bundle: PublishedDeviceBundle; createdAtMs: number } | null> {
    const key = prekeyKey(this.prefix(), chatId, participantId);
    return this.redis.getJson<StoredPrekey>(key);
  }

  /**
   * Remembers that `requester` asked for `target`'s bundle before one existed, until the
   * chat ends: the target may come back much later (COR-1).
   */
  async markWaiting(
    chatId: string,
    target: ParticipantId,
    requester: ParticipantId,
    untilMs: number,
  ): Promise<void> {
    await this.redis.raw.set(
      waiterKey(this.prefix(), chatId, target),
      requester,
      { PXAT: untilMs },
    );
  }

  /** Returns and clears the participant waiting for `target`'s bundle, if any. */
  async takeWaiting(
    chatId: string,
    target: ParticipantId,
  ): Promise<ParticipantId | null> {
    return await this.redis.getDel(waiterKey(this.prefix(), chatId, target));
  }

  async delete(chatId: string, participantId: ParticipantId): Promise<void> {
    const key = prekeyKey(this.prefix(), chatId, participantId);
    await this.redis.del(key);
  }
}
