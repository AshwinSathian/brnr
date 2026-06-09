import { IsBoolean, IsString, IsUUID } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';

export class JoinRandomQueueDto {
  @ApiProperty({ description: 'JWT access token issued by the auth endpoint.' })
  @IsString()
  accessToken!: string;

  @ApiProperty({ description: 'Stable device UUID.' })
  @IsUUID()
  deviceId!: string;
}

export class LeaveRandomQueueDto {}

export class SetRandomAvailabilityDto {
  @ApiProperty({ description: 'JWT access token issued by the auth endpoint.' })
  @IsString()
  accessToken!: string;

  @ApiProperty({ description: 'Stable device UUID.' })
  @IsUUID()
  deviceId!: string;

  @ApiProperty({ description: 'Whether this device is available for random matching.' })
  @IsBoolean()
  available!: boolean;
}
