import {
  REPORT_TTL_SEC,
  REPORT_WINDOW_MS,
  type ReportBundleRequestDto,
  type ReportBundleResponseDto,
  type ReportedMessageDto,
} from '@brnr/contracts';
import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { randomUUID } from 'node:crypto';
import { AppLogger } from '../common/logger/logger.service';
import type { Env } from '../config/env.schema';
import { REDIS_PREFIX } from '@brnr/contracts';
import { RedisService } from '../redis/redis.service';
import {
  type EncryptedPayload,
  encryptReportPayload,
  reportEncryptionKeyFromHex,
} from './report-crypto';
import { reportKey, reportsIndexKey } from './reports-keys';

/** The decrypted shape stored inside a report bundle's ciphertext. */
export type ReportBundlePlaintext = Readonly<{
  category: ReportBundleRequestDto['category'];
  messages: ReportedMessageDto[];
  note?: string;
  devicePlatform: ReportBundleRequestDto['devicePlatform'];
}>;

/** The Redis-stored record for a report — everything but chatId/reportedAt is opaque ciphertext. */
export type StoredReportRecord = EncryptedPayload &
  Readonly<{
    v: 1;
    chatId: string;
    reportedAt: string;
  }>;

@Injectable()
export class ReportsService {
  constructor(
    private readonly redis: RedisService,
    private readonly config: ConfigService<Env, true>,
    private readonly logger: AppLogger,
  ) {}

  private keyPrefix(): string {
    return this.config.get('REDIS_KEY_PREFIX', { infer: true }) ?? REDIS_PREFIX;
  }

  private encryptionKey(): Buffer {
    return reportEncryptionKeyFromHex(
      this.config.get('REPORT_BUNDLE_ENCRYPTION_KEY', { infer: true }),
    );
  }

  /**
   * Bounds the bundle to messages within REPORT_WINDOW_MS of the newest
   * flagged message — mirrors the T&S doc's "20 messages or 10 minutes,
   * whichever is smaller" spec. DTO-level @ArrayMaxSize already enforces
   * the 20-message cap; this enforces the time window server-side too,
   * since a client could otherwise send old messages back-dated.
   */
  private withinReportWindow(
    messages: ReportedMessageDto[],
  ): ReportedMessageDto[] {
    const sentAtMsValues = messages
      .map((m) => Date.parse(m.sentAt))
      .filter((n) => Number.isFinite(n));
    const newest =
      sentAtMsValues.length > 0 ? Math.max(...sentAtMsValues) : Date.now();
    const cutoff = newest - REPORT_WINDOW_MS;

    return messages.filter((m) => {
      const t = Date.parse(m.sentAt);
      return Number.isFinite(t) && t >= cutoff;
    });
  }

  async submitReport(
    chatId: string,
    dto: ReportBundleRequestDto,
  ): Promise<ReportBundleResponseDto> {
    const boundedMessages = this.withinReportWindow(dto.messages);

    const payload: ReportBundlePlaintext = {
      category: dto.category,
      messages: boundedMessages,
      ...(dto.note ? { note: dto.note } : {}),
      devicePlatform: dto.devicePlatform,
    };

    const reportId = randomUUID();
    const reportedAt = new Date().toISOString();

    const encrypted = encryptReportPayload(
      this.encryptionKey(),
      JSON.stringify(payload),
    );

    const record: StoredReportRecord = {
      v: 1,
      chatId,
      reportedAt,
      ...encrypted,
    };

    const prefix = this.keyPrefix();
    const kReport = reportKey(prefix, reportId);
    const kIndex = reportsIndexKey(prefix);

    await this.redis.setJsonEx(kReport, REPORT_TTL_SEC, record);
    await this.redis.zAdd(kIndex, Date.parse(reportedAt), reportId);
    await this.redis.expire(kIndex, REPORT_TTL_SEC);

    // Metadata only — never log message content, even encrypted.
    this.logger.warn('chat_report_bundle_submitted', {
      chatId,
      reportId,
      category: dto.category,
      messageCount: boundedMessages.length,
      droppedForWindow: dto.messages.length - boundedMessages.length,
    });

    return { ok: true, reportId };
  }
}
