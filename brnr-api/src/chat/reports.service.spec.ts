/* eslint-disable @typescript-eslint/no-unsafe-argument, @typescript-eslint/no-unsafe-assignment */
import type { ReportBundleRequestDto } from '@brnr/contracts';
import { DevicePlatform } from '@brnr/contracts';
import {
  decryptReportPayload,
  reportEncryptionKeyFromHex,
} from './report-crypto';
import { ReportsService, type StoredReportRecord } from './reports.service';

const TEST_KEY_HEX = 'b'.repeat(64);

class InMemoryRedisService {
  private readonly kv = new Map<string, string>();
  private readonly ttlSec = new Map<string, number>();
  private readonly zsets = new Map<
    string,
    Array<{ score: number; member: string }>
  >();

  setJsonEx(key: string, ttlSec: number, value: unknown): Promise<void> {
    this.kv.set(key, JSON.stringify(value));
    this.ttlSec.set(key, ttlSec);
    return Promise.resolve();
  }

  getJson<T>(key: string): Promise<T | null> {
    const v = this.kv.get(key);
    return Promise.resolve(v ? (JSON.parse(v) as T) : null);
  }

  zAdd(key: string, score: number, member: string): Promise<void> {
    const list = this.zsets.get(key) ?? [];
    list.push({ score, member });
    this.zsets.set(key, list);
    return Promise.resolve();
  }

  expire(key: string, ttlSec: number): Promise<void> {
    this.ttlSec.set(key, ttlSec);
    return Promise.resolve();
  }

  ttl(key: string): Promise<number> {
    return Promise.resolve(this.ttlSec.get(key) ?? -2);
  }

  members(key: string): Array<{ score: number; member: string }> {
    return this.zsets.get(key) ?? [];
  }
}

class FakeConfigService {
  get(key: string): unknown {
    if (key === 'REDIS_KEY_PREFIX') return 'brnr:';
    if (key === 'REPORT_BUNDLE_ENCRYPTION_KEY') return TEST_KEY_HEX;
    throw new Error(`unexpected config key ${key}`);
  }
}

class FakeLogger {
  warn = jest.fn();
  log = jest.fn();
  error = jest.fn();
  debug = jest.fn();
}

function buildService() {
  const redis = new InMemoryRedisService();
  const service = new ReportsService(
    redis as any,
    new FakeConfigService() as any,
    new FakeLogger() as any,
  );
  return { service, redis };
}

describe('ReportsService', () => {
  const baseDto: ReportBundleRequestDto = {
    category: 'THREATENING',
    messages: [
      {
        senderParticipantId: 'pAbCdEfGhIjKlMn1',
        plaintext: 'hello',
        sentAt: new Date().toISOString(),
      },
    ],
    devicePlatform: DevicePlatform.Ios,
  };

  it('stores an encrypted-at-rest report and returns a reportId', async () => {
    const { service, redis } = buildService();

    const res = await service.submitReport('a1b2c3d4e5f6', baseDto);
    expect(res.ok).toBe(true);
    expect(typeof res.reportId).toBe('string');

    const stored = await redis.getJson<StoredReportRecord>(
      `brnr:report:${res.reportId}`,
    );
    expect(stored).not.toBeNull();
    expect(stored?.chatId).toBe('a1b2c3d4e5f6');

    // The raw stored record must never contain the reported plaintext.
    const rawStr = JSON.stringify(stored);
    expect(rawStr).not.toContain('hello');
    expect(rawStr).not.toContain('THREATENING');

    const decrypted = JSON.parse(
      decryptReportPayload(reportEncryptionKeyFromHex(TEST_KEY_HEX), stored!),
    );
    expect(decrypted).toMatchObject({
      category: 'THREATENING',
      devicePlatform: DevicePlatform.Ios,
      messages: [
        { senderParticipantId: 'pAbCdEfGhIjKlMn1', plaintext: 'hello' },
      ],
    });
  });

  it('indexes the report in the reports:index sorted set for KEYS-scan-free review', async () => {
    const { service, redis } = buildService();
    const res = await service.submitReport('a1b2c3d4e5f6', baseDto);

    const members = redis.members('brnr:reports:index');
    expect(members.some((m) => m.member === res.reportId)).toBe(true);
  });

  it('drops messages older than the 10-minute report window even if the client sent them', async () => {
    const { service, redis } = buildService();
    const now = Date.now();

    const dto: ReportBundleRequestDto = {
      ...baseDto,
      messages: [
        {
          senderParticipantId: 'pAbCdEfGhIjKlMn1',
          plaintext: 'too old',
          sentAt: new Date(now - 20 * 60 * 1000).toISOString(), // 20 minutes ago
        },
        {
          senderParticipantId: 'pAbCdEfGhIjKlMn1',
          plaintext: 'recent',
          sentAt: new Date(now).toISOString(),
        },
      ],
    };

    const res = await service.submitReport('a1b2c3d4e5f6', dto);
    const stored = await redis.getJson<StoredReportRecord>(
      `brnr:report:${res.reportId}`,
    );
    const decrypted = JSON.parse(
      decryptReportPayload(reportEncryptionKeyFromHex(TEST_KEY_HEX), stored!),
    ) as { messages: Array<{ plaintext: string }> };

    expect(decrypted.messages).toHaveLength(1);
    expect(decrypted.messages[0]?.plaintext).toBe('recent');
  });
});
