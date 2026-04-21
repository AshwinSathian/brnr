import { IsBoolean, IsString, IsUUID } from 'class-validator';

export class JoinRandomQueueDto {
  @IsString()
  accessToken!: string;

  @IsUUID()
  deviceId!: string;
}

export class LeaveRandomQueueDto {}

export class SetRandomAvailabilityDto {
  @IsString()
  accessToken!: string;

  @IsUUID()
  deviceId!: string;

  @IsBoolean()
  available!: boolean;
}
