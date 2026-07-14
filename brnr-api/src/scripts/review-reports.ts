/**
 * Founder-review script for report bundles (docs/relaunch/02-trust-safety-compliance.md §3.1).
 *
 * Report bundles are retained 30 days, encrypted at rest, and otherwise
 * invisible to the server. This script is the only intended way to read
 * them — it pages `reports:index` (a Redis sorted set, most recent first)
 * so a founder can review without a `KEYS` scan, decrypts each bundle with
 * REPORT_BUNDLE_ENCRYPTION_KEY, and prints it to stdout.
 *
 * Usage: cd brnr-api && npx ts-node -r tsconfig-paths/register src/scripts/review-reports.ts [limit]
 */
import { REDIS_PREFIX } from '@brnr/contracts';
import { NestFactory } from '@nestjs/core';
import { ConfigService } from '@nestjs/config';
import 'reflect-metadata';
import { AppModule } from '../app.module';
import type { Env } from '../config/env.schema';
import { RedisService } from '../redis/redis.service';
import {
  decryptReportPayload,
  reportEncryptionKeyFromHex,
} from '../chat/report-crypto';
import { reportKey, reportsIndexKey } from '../chat/reports-keys';
import type { StoredReportRecord } from '../chat/reports.service';

async function main() {
  const limit = Number.parseInt(process.argv[2] ?? '20', 10) || 20;

  const app = await NestFactory.createApplicationContext(AppModule, {
    logger: false,
  });

  const redis = app.get(RedisService);
  const config = app.get<ConfigService<Env, true>>(ConfigService);

  const prefix =
    config.get('REDIS_KEY_PREFIX', { infer: true }) ?? REDIS_PREFIX;
  const key = reportEncryptionKeyFromHex(
    config.get('REPORT_BUNDLE_ENCRYPTION_KEY', { infer: true }),
  );

  const kIndex = reportsIndexKey(prefix);
  // Sorted set is scored by reportedAt ms ascending — reverse for most-recent-first.
  const reportIds = (await redis.raw.zRange(kIndex, 0, limit - 1, {
    REV: true,
  })) as string[];

  if (reportIds.length === 0) {
    console.log('No reports in the last 30 days.');
    await app.close();
    return;
  }

  for (const reportId of reportIds) {
    const record = await redis.getJson<StoredReportRecord>(
      reportKey(prefix, reportId),
    );
    if (!record) {
      console.log(`[${reportId}] expired or missing — skipped`);
      continue;
    }

    try {
      const plaintext = decryptReportPayload(key, record);
      console.log('---');
      console.log(`reportId:   ${reportId}`);
      console.log(`chatId:     ${record.chatId}`);
      console.log(`reportedAt: ${record.reportedAt}`);
      console.log(JSON.stringify(JSON.parse(plaintext), null, 2));
    } catch (err) {
      console.error(
        `[${reportId}] failed to decrypt:`,
        err instanceof Error ? err.message : err,
      );
    }
  }

  await app.close();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
