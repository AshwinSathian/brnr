import {
  IsEnum,
  IsOptional,
  IsString,
  IsUUID,
  MinLength,
} from "class-validator";

export const BRNR_DEVICES_ROUTES = {
  root: "devices",
  register: "register",
} as const;

export enum DevicePlatform {
  Ios = "ios",
  Android = "android",
}

export class BrnrDeviceRegisterRequestDto {
  @IsUUID()
  deviceId!: string;

  @IsEnum(DevicePlatform)
  platform!: DevicePlatform;

  @IsString()
  @MinLength(1)
  token!: string;

  @IsOptional()
  @IsString()
  @MinLength(1)
  deviceName?: string;
}

export class BrnrDeviceRegisterResponseDto {
  ok!: true;
}
