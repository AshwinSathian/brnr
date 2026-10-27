import { BrnrDeviceRegisterRequestDto } from '@brnr/contracts';
import { Injectable } from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import { AppLogger } from '../common/logger/logger.service';
import { DeviceRepo } from './repos/device.repo';

@Injectable()
export class DevicesService {
  constructor(
    private readonly repo: DeviceRepo,
    private readonly logger: AppLogger,
  ) {}

  async register(
    userId: string,
    dto: BrnrDeviceRegisterRequestDto,
  ): Promise<{ ok: true; wakeToken: string }> {
    const existing = await this.repo.getByUserDevice(userId, dto.deviceId);
    const wakeToken =
      existing?.wakeToken ?? randomBytes(32).toString('base64url');

    // Privacy: never log raw device token
    this.logger.log(
      `device registered/updated platform=${dto.platform} hasToken=${Boolean(dto.token)} hasWakeToken=${Boolean(existing?.wakeToken)}`,
    );

    await this.repo.upsert({
      userId,
      deviceId: dto.deviceId,
      platform: dto.platform,
      token: dto.token,
      wakeToken,
    });

    return { ok: true, wakeToken };
  }

  /**
   * L-1: revokes a device's standing. Idempotent — safe to call on an
   * already-revoked or unknown device. Revocation is by userId+deviceId, so
   * only the owning authenticated user can revoke their own devices (never
   * cross-user).
   */
  async revoke(userId: string, deviceId: string): Promise<{ ok: true }> {
    await this.repo.revoke(userId, deviceId);

    this.logger.log('device revoked');

    return { ok: true };
  }
}
