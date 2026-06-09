import { BRNR_MEDIA_ROUTES } from '@brnr/contracts';
import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Cron, CronExpression } from '@nestjs/schedule';
import { randomUUID } from 'node:crypto';
import { AppLogger } from '../common/logger/logger.service';
import type { Env } from '../config/env.schema';
import { RedisService } from '../redis/redis.service';
import { mediaKey, mediaKeyPattern } from './media-redis-keys';

void BRNR_MEDIA_ROUTES; // ensure import is used for tree-shaking

export type StoredMedia = Readonly<{
  mediaId: string;
  expiresAt: string;
}>;

@Injectable()
export class MediaStoreService {
  constructor(
    private readonly redis: RedisService,
    private readonly config: ConfigService<Env, true>,
    private readonly logger: AppLogger,
  ) {}

  async store(blob: string, ttlSec: number): Promise<StoredMedia> {
    const mediaId = randomUUID();
    const prefix = this.config.get('REDIS_KEY_PREFIX', { infer: true });
    const key = mediaKey(prefix, mediaId);

    await this.redis.raw.set(key, blob, { EX: ttlSec });

    const expiresAt = new Date(Date.now() + ttlSec * 1000).toISOString();
    return { mediaId, expiresAt };
  }

  async retrieve(mediaId: string): Promise<string | null> {
    const prefix = this.config.get('REDIS_KEY_PREFIX', { infer: true });
    const key = mediaKey(prefix, mediaId);
    return this.redis.raw.get(key);
  }

  /**
   * Hourly monitoring pass — counts active media blobs and emits a metric.
   * Actual expiry is handled by Redis TTL; this job exists for observability.
   */
  @Cron(CronExpression.EVERY_HOUR)
  async auditMediaBlobs(): Promise<void> {
    try {
      const prefix = this.config.get('REDIS_KEY_PREFIX', { infer: true });
      const pattern = mediaKeyPattern(prefix);
      let count = 0;
      for await (const keys of this.redis.raw.scanIterator({
        MATCH: pattern,
        COUNT: 500,
      })) {
        count += (Array.isArray(keys) ? keys.length : 1);
      }

      this.logger.log('media_blobs_audit', { activeCount: count });
    } catch (err) {
      this.logger.error(
        'media_blobs_audit_failed',
        err instanceof Error ? err.stack : undefined,
      );
    }
  }
}
