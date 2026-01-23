import type { CiphertextBundle } from '@brnr/contracts';
import { MAX_MESSAGE_LEN } from '@brnr/contracts';
import { Type } from 'class-transformer';
import {
  IsISO8601,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  Min,
  ValidateNested,
} from 'class-validator';

export class CiphertextBundleDto implements CiphertextBundle {
  @IsInt()
  @Min(1)
  v!: number;

  @IsString()
  alg!: string;

  @IsString()
  ct!: string;

  @IsOptional()
  @IsString()
  iv?: string;

  @IsOptional()
  @IsString()
  tag?: string;
}

export class ClientHelloDto {
  @IsString()
  accessToken!: string;

  @IsUUID()
  deviceId!: string;

  @IsUUID()
  chatId!: string;

  @IsOptional()
  @IsISO8601()
  since?: string;
}

export class SendMessageDto {
  @IsUUID()
  chatId!: string;

  @IsUUID()
  clientMessageId!: string;

  @IsISO8601()
  createdAt!: string;

  @IsInt()
  @Min(0)
  @Max(MAX_MESSAGE_LEN)
  plaintextLen!: number;

  @ValidateNested()
  @Type(() => CiphertextBundleDto)
  body!: CiphertextBundleDto;
}

export class DeleteMessageDto {
  @IsUUID()
  chatId!: string;

  @IsUUID()
  messageId!: string;
}
