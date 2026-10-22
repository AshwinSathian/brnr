import { DevicePlatform } from '@brnr/contracts';
import { ConfigModule } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { envSchema } from '../config/env.schema';
import { RedisService } from '../redis/redis.service';
import { ChatRosterRepo, type ChatRosterEntry } from './chat-roster.repo';

class InMemoryRedisService {
  private readonly kv = new Map<string, string>();

  setJsonEx(key: string, _ttlSec: number, value: unknown): Promise<void> {
    this.kv.set(key, JSON.stringify(value));
    return Promise.resolve();
  }

  getJson<T>(key: string): Promise<T | null> {
    const v = this.kv.get(key);
    return Promise.resolve(v ? (JSON.parse(v) as T) : null);
  }

  set(key: string, value: string): Promise<void> {
    this.kv.set(key, value);
    return Promise.resolve();
  }

  expire(_key: string, _ttlSec: number): Promise<void> {
    return Promise.resolve();
  }

  get(key: string): Promise<string | null> {
    return Promise.resolve(this.kv.get(key) ?? null);
  }
}

// Baseline required env vars (JWT secrets, REDIS_URL, REPORT_BUNDLE_ENCRYPTION_KEY)
// are set by test/env-setup.ts (jest `setupFiles`), which runs before this file.

describe('ChatRosterRepo.setNickname', () => {
  let roster: ChatRosterRepo;

  beforeEach(async () => {
    const mod = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({
          isGlobal: true,
          validate: (raw) => envSchema.parse(raw),
        }),
      ],
      providers: [
        ChatRosterRepo,
        { provide: RedisService, useClass: InMemoryRedisService },
      ],
    }).compile();

    roster = mod.get(ChatRosterRepo);
  });

  const baseEntry: ChatRosterEntry = {
    participantId: 'pAbCdEfGhIjKlMn1',
    joinedAt: Date.now(),
    e2eeBundleAvailable: false,
    userId: 'user-1',
    deviceId: 'device-1',
    platform: DevicePlatform.Web,
  };

  it('sets a nickname on an existing entry, reflected in listPublic()', async () => {
    await roster.upsert('c1', baseEntry);
    await roster.setNickname('c1', baseEntry.participantId, 'Nightowl');

    const entry = await roster.getByParticipantId(
      'c1',
      baseEntry.participantId,
    );
    expect(entry?.nickname).toBe('Nightowl');

    const pub = await roster.listPublic('c1');
    expect(pub).toHaveLength(1);
    expect(pub[0]).toMatchObject({ nickname: 'Nightowl' });
  });

  it('is a no-op for a participant not in the roster', async () => {
    await roster.setNickname('c1', 'pNeverJoinedXXXX', 'Ghost');
    const entry = await roster.getByParticipantId('c1', 'pNeverJoinedXXXX');
    expect(entry).toBeNull();
  });

  it('clears a nickname when set to an empty string', async () => {
    await roster.upsert('c1', baseEntry);
    await roster.setNickname('c1', baseEntry.participantId, 'Nightowl');
    await roster.setNickname('c1', baseEntry.participantId, '');

    const entry = await roster.getByParticipantId(
      'c1',
      baseEntry.participantId,
    );
    expect(entry?.nickname).toBe('');

    const pub = await roster.listPublic('c1');
    // listPublic omits the field entirely when nickname is falsy (matches
    // the "unset" wire shape rather than sending an empty string).
    expect(pub[0]).not.toHaveProperty('nickname');
  });

  it('a reconnect upsert preserves a previously-set nickname instead of clobbering it', async () => {
    await roster.upsert('c1', baseEntry);
    await roster.setNickname('c1', baseEntry.participantId, 'Nightowl');

    // Simulates a rejoin: gateway calls upsert() again with a fresh entry
    // object that has no `nickname` field at all.
    await roster.upsert('c1', { ...baseEntry, joinedAt: Date.now() + 1000 });

    const entry = await roster.getByParticipantId(
      'c1',
      baseEntry.participantId,
    );
    expect(entry?.nickname).toBe('Nightowl');
  });
});
