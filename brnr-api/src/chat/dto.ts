import {
  CHAT_ID_REGEX,
  CHAT_TTL_OPTIONS,
  DELETE_TOKEN_MAX_LEN,
  DELETE_TOKEN_MIN_LEN,
  DELETE_TOKEN_SHA256_HEX_LEN,
  E2eeDeviceBundleSigPayloadVersion,
  MESSAGE_LEN_BUCKET_UPPER_BOUNDS,
  MAX_MESSAGE_BODY_LEN,
  MAX_MESSAGE_LEN,
  MessageBodyType,
  PARTICIPANT_ID_REGEX,
} from '@brnr/contracts';
import {
  IsBoolean,
  IsEnum,
  IsISO8601,
  IsInt,
  IsIn,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  Min,
  MinLength,
  MaxLength,
  Matches,
  ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';

const DELETE_TOKEN_SHA256_HEX_REGEX = new RegExp(
  `^[a-f0-9]{${DELETE_TOKEN_SHA256_HEX_LEN}}$`,
);

class DeviceBundleCapabilitiesDto {
  @IsOptional()
  @IsBoolean()
  supportsE2EEv2?: boolean;
}

class DeviceKeyBundleDto {
  @IsIn([1])
  v!: 1;

  @IsUUID()
  deviceId!: string;

  @IsString()
  @MinLength(32)
  @MaxLength(128)
  identitySignPkB64!: string;

  @IsString()
  @MinLength(32)
  @MaxLength(128)
  identityBoxPkB64!: string;

  @IsString()
  @MinLength(32)
  @MaxLength(128)
  signedPrekeyBoxPkB64!: string;

  @IsString()
  @MinLength(32)
  @MaxLength(128)
  signedPrekeySigB64!: string;

  @IsISO8601()
  createdAt!: string;

  @IsOptional()
  @IsObject()
  @ValidateNested()
  @Type(() => DeviceBundleCapabilitiesDto)
  capabilities?: DeviceBundleCapabilitiesDto;

  @IsOptional()
  @IsIn([
    E2eeDeviceBundleSigPayloadVersion.LegacyV1,
    E2eeDeviceBundleSigPayloadVersion.V1_1,
  ])
  bundleSigPayloadV?:
    | typeof E2eeDeviceBundleSigPayloadVersion.LegacyV1
    | typeof E2eeDeviceBundleSigPayloadVersion.V1_1;
}

export class ClientHelloDto {
  @IsString()
  accessToken!: string;

  @IsUUID()
  deviceId!: string;

  @IsString()
  @Matches(CHAT_ID_REGEX)
  chatId!: string;

  @IsString()
  @Matches(PARTICIPANT_ID_REGEX)
  participantId!: string;

  @IsOptional()
  @IsISO8601()
  since?: string;

  @IsOptional()
  @IsObject()
  @ValidateNested()
  @Type(() => DeviceKeyBundleDto)
  e2eeDeviceBundle?: DeviceKeyBundleDto;

  @IsOptional()
  @IsIn([...CHAT_TTL_OPTIONS])
  chatTtl?: (typeof CHAT_TTL_OPTIONS)[number];
}

export class SendMessageDto {
  @IsString()
  @Matches(CHAT_ID_REGEX)
  chatId!: string;

  @IsUUID()
  @IsOptional()
  clientMessageId?: string;

  @IsISO8601()
  createdAt!: string;

  @IsOptional()
  @IsString()
  @Matches(DELETE_TOKEN_SHA256_HEX_REGEX)
  @MinLength(DELETE_TOKEN_SHA256_HEX_LEN)
  @MaxLength(DELETE_TOKEN_SHA256_HEX_LEN)
  deleteTokenHash?: string;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(MAX_MESSAGE_LEN)
  plaintextLen?: number;

  @IsOptional()
  @IsIn(MESSAGE_LEN_BUCKET_UPPER_BOUNDS)
  plaintextLenBucket?: number;

  @IsOptional()
  @IsEnum(MessageBodyType)
  bodyType?: MessageBodyType;

  @IsString()
  @MinLength(1)
  @Matches(/\S/, {
    message: 'body must contain at least one non-whitespace character',
  })
  @MaxLength(MAX_MESSAGE_BODY_LEN)
  body!: string;

  @IsOptional()
  @IsBoolean()
  burnAfterReading?: boolean;
}

export class DeleteMessageDto {
  @IsString()
  @Matches(CHAT_ID_REGEX)
  chatId!: string;

  @IsUUID()
  messageId!: string;

  @IsOptional()
  @IsString()
  @MinLength(DELETE_TOKEN_MIN_LEN)
  @MaxLength(DELETE_TOKEN_MAX_LEN)
  deleteToken?: string;
}

export class MessageBurnDto {
  @IsString()
  @Matches(CHAT_ID_REGEX)
  chatId!: string;

  @IsUUID()
  messageId!: string;
}

class PrekeyBundlePayloadDto {
  @IsIn([2])
  v!: 2;

  @IsString()
  @Matches(CHAT_ID_REGEX)
  chatId!: string;

  @IsString()
  @Matches(PARTICIPANT_ID_REGEX)
  participantId!: string;

  @IsObject()
  @ValidateNested()
  @Type(() => DeviceKeyBundleDto)
  bundle!: DeviceKeyBundleDto;
}

export class PrekeyBundlePublishDto extends PrekeyBundlePayloadDto {}

export class PrekeyBundleRequestDto {
  @IsIn([2])
  v!: 2;

  @IsString()
  @Matches(CHAT_ID_REGEX)
  chatId!: string;

  @IsString()
  @Matches(PARTICIPANT_ID_REGEX)
  requesterParticipantId!: string;

  @IsString()
  @Matches(PARTICIPANT_ID_REGEX)
  targetParticipantId!: string;
}

export class TypingDto {
  @IsString()
  @Matches(CHAT_ID_REGEX)
  chatId!: string;

  @IsString()
  @Matches(PARTICIPANT_ID_REGEX)
  participantId!: string;
}

export class MessageSeenDto {
  @IsString()
  @Matches(CHAT_ID_REGEX)
  chatId!: string;

  @IsUUID()
  messageId!: string;

  @IsISO8601()
  seenAt!: string;
}
