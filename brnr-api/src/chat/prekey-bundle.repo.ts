import type { ParticipantId } from '@brnr/contracts';
import type { Bundle } from 'brnr-e2ee';
import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Env } from '../config/env.schema';
import { RedisService } from '../redis/redis.service';
import { e2ee } from './e2ee';

/** stored: first publish. same: an identical republish (no-op). conflict: another bundle holds the key. */
export type UpsertResult = 'stored' | 'same' | 'conflict';

type StoredPrekey = {
  bundle: Bundle;
  createdAtMs: number;
};

function prekeyKey(
  prefix: string,
  chatId: string,
  participantId: string,
): string {
  return `${prefix}prekey:${chatId}:${participantId}`;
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
    bundle: Bundle,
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
  ): Promise<{ bundle: Bundle; createdAtMs: number } | null> {
    const key = prekeyKey(this.prefix(), chatId, participantId);
    return this.redis.getJson<StoredPrekey>(key);
  }

  async delete(chatId: string, participantId: ParticipantId): Promise<void> {
    const key = prekeyKey(this.prefix(), chatId, participantId);
    await this.redis.del(key);
  }
}
