import type { ParticipantId, PublishedDeviceBundle } from '@brnr/contracts';
import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Env } from '../config/env.schema';
import { RedisService } from '../redis/redis.service';

export const PREKEY_TTL_SEC = 30 * 60; // 30-minute TTL matches the original in-memory value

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

@Injectable()
export class PrekeyBundleRepo {
  constructor(
    private readonly redis: RedisService,
    private readonly config: ConfigService<Env, true>,
  ) {}

  private prefix(): string {
    return this.config.get('REDIS_KEY_PREFIX', { infer: true });
  }

  async upsert(
    chatId: string,
    participantId: ParticipantId,
    bundle: PublishedDeviceBundle,
  ): Promise<void> {
    const key = prekeyKey(this.prefix(), chatId, participantId);
    const stored: StoredPrekey = { bundle, createdAtMs: Date.now() };
    await this.redis.setJsonEx(key, PREKEY_TTL_SEC, stored);
  }

  async get(
    chatId: string,
    participantId: ParticipantId,
  ): Promise<{ bundle: PublishedDeviceBundle; createdAtMs: number } | null> {
    const key = prekeyKey(this.prefix(), chatId, participantId);
    return this.redis.getJson<StoredPrekey>(key);
  }

  async delete(chatId: string, participantId: ParticipantId): Promise<void> {
    const key = prekeyKey(this.prefix(), chatId, participantId);
    await this.redis.del(key);
  }
}
