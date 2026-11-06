import { BrnrDeviceRegisterRequestDto } from '@brnr/contracts';
import { Injectable } from '@nestjs/common';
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
  ): Promise<{ ok: true }> {
    this.logger.log(`device registered/updated platform=${dto.platform}`);

    await this.repo.upsert({
      userId,
      deviceId: dto.deviceId,
      platform: dto.platform,
    });

    return { ok: true };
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
