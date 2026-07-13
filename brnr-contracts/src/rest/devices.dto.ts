import {
  IsBoolean,
  IsEnum,
  IsOptional,
  IsString,
  IsUUID,
  MinLength,
} from "class-validator";

export const BRNR_DEVICES_ROUTES = {
  root: "devices",
  register: "register",
  availability: "availability",
  revoke: "revoke",
} as const;

export enum DevicePlatform {
  Ios = "ios",
  Android = "android",
  Web = "web",
}

export class BrnrDeviceRegisterRequestDto {
  @IsUUID()
  deviceId!: string;

  @IsEnum(DevicePlatform)
  platform!: DevicePlatform;

  /**
   * Optional for v1: users can deny push permissions.
   * If omitted, the server should still register the device identity.
   */
  @IsOptional()
  @IsString()
  @MinLength(1)
  token?: string;

  @IsOptional()
  @IsString()
  @MinLength(1)
  deviceName?: string;
}

export class BrnrDeviceRegisterResponseDto {
  ok!: true;

  /**
   * Opaque capability used only to validate wake push notifications.
   * Backward compatible: older servers may omit this field.
   */
  wakeToken?: string;
}

export class BrnrDeviceAvailabilityRequestDto {
  @IsUUID()
  deviceId!: string;

  @IsBoolean()
  available!: boolean;
}

export class BrnrDeviceAvailabilityResponseDto {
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
