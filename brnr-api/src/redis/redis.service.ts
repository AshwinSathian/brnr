import {
  Injectable,
  OnModuleDestroy,
  OnModuleInit,
  Optional,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createClient, type RedisClientType } from 'redis';
import { AppLogger } from '../common/logger/logger.service';
import type { Env } from '../config/env.schema';
import type { MetricsService } from '../metrics/metrics.service';

/**
 * Shares of maxmemory (ZSEC-1). Above the first no chat is created, so what is left serves the
 * chats already running; above the second nothing new is stored (messages, reports), so the
 * small writes (tokens, seat claims, hellos) still fit.
 */
export const MEMORY_FOR_NEW_CHATS = 0.7;
export const MEMORY_FULL = 0.9;

@Injectable()
export class RedisService implements OnModuleInit, OnModuleDestroy {
  private client!: RedisClientType;
  private isConnected = false;
  private lost = false;
  private readonly reconnectListeners: Array<() => void> = [];

  constructor(
    private readonly config: ConfigService<Env, true>,
    private readonly logger: AppLogger,
    @Optional() private readonly metrics: MetricsService | null,
  ) {}

  get raw(): RedisClientType {
    return this.client;
  }

  async onModuleInit(): Promise<void> {
    // Idempotent: a second init (a test module reusing this instance) would orphan a socket.
    if (this.isConnected) return;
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

    this.watch(this.client);
    await this.client.connect();
    this.isConnected = true;

    this.logger.log('redis connected', { hasUrl: Boolean(url) });
  }

  /**
   * Called each time Redis is back after the connection dropped. BRNR's Redis keeps nothing on
   * disk, so a restart has lost every chat: the gateway then drops its sockets, and each client's
   * fresh hello learns the chat is gone instead of showing a live chat that isn't.
   */
  onReconnect(fn: () => void): void {
    this.reconnectListeners.push(fn);
  }

  private watch(client: { on(event: string, fn: () => void): unknown }): void {
    client.on('reconnecting', () => {
      this.lost = true;
    });
    client.on('ready', () => {
      if (!this.lost) return;
      this.lost = false;
      this.logger.warn('redis reconnected');
      for (const fn of this.reconnectListeners) fn();
    });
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
    const end = this.metrics?.redisOpDuration.startTimer({ op: 'set_json' });
    try {
      const payload = JSON.stringify(value);
      await this.client.set(key, payload, { EX: ttlSec });
    } finally {
      end?.();
    }
  }

  async getJson<T>(key: string): Promise<T | null> {
    const end = this.metrics?.redisOpDuration.startTimer({ op: 'get_json' });
    try {
      const v = await this.client.get(key);
      if (!v) return null;
      return JSON.parse(v) as T;
    } finally {
      end?.();
    }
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

  async set(
    key: string,
    value: string,
    options?: { ex?: number },
  ): Promise<void> {
    if (options?.ex != null) {
      await this.client.set(key, value, { EX: options.ex });
    } else {
      await this.client.set(key, value);
    }
  }

  async get(key: string): Promise<string | null> {
    return this.client.get(key);
  }

  /** GETDEL — atomically read and delete a key. Returns null if key didn't exist. */
  async getDel(key: string): Promise<string | null> {
    return this.client.getDel(key);
  }

  /** SET key value EX ttlSec NX — returns true if key was set (didn't exist). */
  async setNx(key: string, value: string, ttlSec: number): Promise<boolean> {
    const result = await this.client.set(key, value, { EX: ttlSec, NX: true });
    return result === 'OK';
  }

  /** RPUSH — append to tail of list; returns new list length. */
  async rPush(key: string, value: string): Promise<number> {
    return this.client.rPush(key, value);
  }

  /** LPOP — remove and return head of list; returns null if empty. */
  async lPop(key: string): Promise<string | null> {
    return this.client.lPop(key);
  }

  /** LLEN — length of list. */
  async lLen(key: string): Promise<number> {
    return this.client.lLen(key);
  }

  /** LREM — remove up to count occurrences of value from list. */
  async lRem(key: string, count: number, value: string): Promise<number> {
    return this.client.lRem(key, count, value);
  }

  /**
   * Evaluate a Lua script atomically.
   * @param script  Lua source
   * @param keys    KEYS[] array
   * @param args    ARGV[] array
   */
  async eval(script: string, keys: string[], args: string[]): Promise<unknown> {
    const end = this.metrics?.redisOpDuration.startTimer({ op: 'eval' });
    try {
      return await this.client.eval(script, { keys, arguments: args });
    } finally {
      end?.();
    }
  }

  private memo: { at: number; use: Promise<number> } | null = null;
  private memoryInfoWarned = false;

  /**
   * used_memory / maxmemory from INFO, 0 when unknown (no maxmemory, or INFO refused), cached
   * for a second so a burst of sends costs one INFO (ZSEC-1). Fails open: noeviction still
   * stops writes at the limit; this only keeps headroom for chats already running.
   */
  memoryUse(now = Date.now()): Promise<number> {
    if (this.memo && now - this.memo.at < 1000) return this.memo.use;
    let timer: ReturnType<typeof setTimeout> | undefined;
    // node-redis queues commands while reconnecting: a hung INFO must not hang the caller.
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error('info timeout')), 250);
    });
    const use = Promise.race([this.client.info('memory'), timeout])
      .finally(() => clearTimeout(timer))
      .then(parseMemoryUse, (err) => {
        if (!this.memoryInfoWarned)
          this.logger.warn('redis_memory_info_failed', {
            error: err instanceof Error ? err.message : 'unknown',
          });
        this.memoryInfoWarned = true;
        return 0;
      });
    this.memo = { at: now, use };
    return use;
  }

  /** PING — returns true if Redis responds within ~1 s. */
  async ping(): Promise<boolean> {
    if (!this.isConnected) return false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const response = await Promise.race([
        this.client.ping(),
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(new Error('ping timeout')), 1000);
        }),
      ]);
      return response === 'PONG';
    } catch {
      return false;
    } finally {
      clearTimeout(timer);
    }
  }
}

/** used_memory / maxmemory from an INFO memory reply; 0 without a maxmemory. */
export function parseMemoryUse(info: string): number {
  const field = (name: string) =>
    Number(new RegExp(`^${name}:(\\d+)`, 'm').exec(info)?.[1] ?? 0);
  const max = field('maxmemory');
  return max > 0 ? field('used_memory') / max : 0;
}
