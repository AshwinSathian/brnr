import { DevicePlatform, MESSAGE_TTL_SEC } from '@brnr/contracts';
import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  PUSH_DEFAULTS,
  PUSH_NOTIFICATION_STRINGS,
  buildWakeData,
} from '../common/constants/push.constants';
import { AppLogger } from '../common/logger/logger.service';
import type { Env } from '../config/env.schema';
import { DeviceRepo } from '../devices/repos/device.repo';
import { ApnsProvider } from './providers/apns.provider';
import { FcmProvider } from './providers/fcm.provider';
import type { PushRosterTarget, PushWakeMessage } from './providers/push.types';

function toBool(v: unknown): boolean {
  return v === true || v === 'true' || v === 1 || v === '1';
}

function toNumber(v: unknown): number {
  if (typeof v === 'number') return v;
  if (typeof v === 'string') return Number(v);
  return Number.NaN;
}

@Injectable()
export class PushService {
  constructor(
    private readonly config: ConfigService<Env, true>,
    private readonly devices: DeviceRepo,
    private readonly logger: AppLogger,
    private readonly fcm: FcmProvider,
    private readonly apns: ApnsProvider,
  ) {}

  async wakeUpOfflineTargets(
    input: { chatId: string; messageId?: string },
    targets: PushRosterTarget[],
  ): Promise<void> {
    const enabledRaw: unknown = this.config.get('PUSH_ENABLED');
    if (!toBool(enabledRaw)) return;

    if (targets.length === 0) return;

    const ttlRaw: unknown = this.config.get('PUSH_TTL_SEC');
    let ttlSec = toNumber(ttlRaw);

    if (Number.isNaN(ttlSec)) ttlSec = PUSH_DEFAULTS.ttlSec;
    ttlSec = this.clampTtl(ttlSec);
    if (ttlSec > MESSAGE_TTL_SEC) ttlSec = MESSAGE_TTL_SEC;

    const dedup = new Map<string, PushRosterTarget>();
    for (const t of targets) dedup.set(`${t.userId}:${t.deviceId}`, t);

    const jobs = Array.from(dedup.values()).map(async (t) => {
      const pushTarget = this.devices.getPushTarget(t.userId, t.deviceId);
      if (!pushTarget) return;

      const msg: PushWakeMessage = {
        platform: pushTarget.platform,
        token: pushTarget.token,
        ttlSec,
        notification: {
          title: PUSH_NOTIFICATION_STRINGS.title,
          body: PUSH_NOTIFICATION_STRINGS.body,
        },
        data: buildWakeData({
          chatId: input.chatId,
          messageId: input.messageId,
        }),
      };

      try {
        if (msg.platform === DevicePlatform.Android) {
          await this.fcm.send(msg);
          return;
        }
        if (msg.platform === DevicePlatform.Ios) {
          await this.apns.send(msg);
          return;
        }

        this.logger.warn('push_skipped_unknown_platform', {
          chatId: input.chatId,
          userId: t.userId,
          deviceId: t.deviceId,
        });
      } catch (err: unknown) {
        const name = err instanceof Error ? err.name : 'Error';
        this.logger.warn('push_send_error', {
          chatId: input.chatId,
          userId: t.userId,
          deviceId: t.deviceId,
          name,
        });
      }
    });

    await Promise.allSettled(jobs);
  }

  private clampTtl(ttl: number): number {
    if (ttl < PUSH_DEFAULTS.minTtlSec) return PUSH_DEFAULTS.minTtlSec;
    if (ttl > PUSH_DEFAULTS.maxTtlSec) return PUSH_DEFAULTS.maxTtlSec;
    return ttl;
  }
}
