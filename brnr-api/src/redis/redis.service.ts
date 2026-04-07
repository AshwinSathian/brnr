import { Injectable, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createClient, type RedisClientType } from 'redis';
import { AppLogger } from '../common/logger/logger.service';
import type { Env } from '../config/env.schema';

@Injectable()
export class RedisService implements OnModuleInit, OnModuleDestroy {
  private client!: RedisClientType;
  private isConnected = false;

  constructor(
    private readonly config: ConfigService<Env, true>,
    private readonly logger: AppLogger,
  ) {}

  get raw(): RedisClientType {
    return this.client;
  }

  async onModuleInit(): Promise<void> {
    const url = this.config.get('REDIS_URL', { infer: true });

    this.client = createClient({ url });
    this.client.on('error', (err) => {
      // Metadata only; never log payloads.
      this.logger.error(
        'redis client error',
        err instanceof Error ? err.stack : undefined,
        {
          code: err instanceof Error ? err.name : 'RedisError',
        },
      );
    });

    await this.client.connect();
    this.isConnected = true;

    this.logger.log('redis connected', { hasUrl: Boolean(url) });
  }

  async onModuleDestroy(): Promise<void> {
    if (!this.client || !this.isConnected) return;

    try {
      await this.client.quit();
      this.logger.log('redis disconnected');
    } finally {
      this.isConnected = false;
    }
  }

  async setJsonEx(key: string, ttlSec: number, value: unknown): Promise<void> {
    const payload = JSON.stringify(value);
    await this.client.set(key, payload, { EX: ttlSec });
  }

  async getJson<T>(key: string): Promise<T | null> {
    const v = await this.client.get(key);
    if (!v) return null;
    return JSON.parse(v) as T;
  }

  async del(key: string): Promise<number> {
    return this.client.del(key);
  }

  async zAdd(key: string, score: number, member: string): Promise<void> {
    await this.client.zAdd(key, [{ score, value: member }]);
  }

  async zRangeByScore(
    key: string,
    min: number,
    max: number,
    limit: number,
  ): Promise<string[]> {
    // node-redis uses zRangeByScore with optional LIMIT params
    return this.client.zRangeByScore(key, min, max, {
      LIMIT: { offset: 0, count: limit },
    });
  }

  async zRange(key: string, start: number, stop: number): Promise<string[]> {
    return this.client.zRange(key, start, stop);
  }

  async zRem(key: string, member: string): Promise<void> {
    await this.client.zRem(key, member);
  }

  async expire(key: string, ttlSec: number): Promise<void> {
    await this.client.expire(key, ttlSec);
  }

  async ttl(key: string): Promise<number> {
    return this.client.ttl(key);
  }
}
