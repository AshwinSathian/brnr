import { IsEnum, IsUUID } from "class-validator";
import { DevicePlatform } from "./constants";

export class BrnrDeviceRegisterRequestDto {
  @IsUUID()
  deviceId!: string;

  @IsEnum(DevicePlatform)
  platform!: DevicePlatform;
}

export class BrnrDeviceRegisterResponseDto {
  ok!: true;
}

/**
 * Revokes a specific device's standing. Once revoked, that device's future
 * ClientHellos are rejected with DEVICE_NOT_REGISTERED (chat.gateway.ts)
 * even though the device was previously registered — e.g. after a lost or
 * stolen device, or a suspected key compromise.
 */
export class BrnrDeviceRevokeRequestDto {
  @IsUUID()
  deviceId!: string;
}

export class BrnrDeviceRevokeResponseDto {
  ok!: true;
}
