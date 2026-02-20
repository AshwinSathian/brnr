import {
  CHAT_ID_REGEX,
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
  ArrayMaxSize,
  IsArray,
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

export class KeyShareRequestDto {
  @IsIn([1])
  v!: 1;

  @IsString()
  @Matches(CHAT_ID_REGEX)
  chatId!: string;

  @IsString()
  @Matches(PARTICIPANT_ID_REGEX)
  requesterParticipantId!: string;

  @IsInt()
  @Min(1)
  neededChatEpoch!: number;

  @IsUUID()
  neededSenderDeviceId!: string;

  @IsString()
  @MinLength(8)
  @MaxLength(64)
  neededSenderKeyId!: string;

  @IsOptional()
  @IsObject()
  @ValidateNested()
  @Type(() => DeviceKeyBundleDto)
  requesterBundle?: DeviceKeyBundleDto;
}

class WrappedSenderKeyDto {
  @IsInt()
  @Min(1)
  chatEpoch!: number;

  @IsUUID()
  senderDeviceId!: string;

  @IsString()
  @MinLength(8)
  @MaxLength(64)
  senderKeyId!: string;

  @IsString()
  @MinLength(16)
  @MaxLength(256)
  nonceB64!: string;

  @IsString()
  @MinLength(16)
  @MaxLength(2048)
  ciphertextB64!: string;
}

export class KeyShareDto {
  @IsIn([1])
  v!: 1;

  @IsString()
  @Matches(CHAT_ID_REGEX)
  chatId!: string;

  @IsString()
  @Matches(PARTICIPANT_ID_REGEX)
  fromParticipantId!: string;

  @IsString()
  @Matches(PARTICIPANT_ID_REGEX)
  toParticipantId!: string;

  @IsString()
  @MinLength(32)
  @MaxLength(128)
  senderIdentityBoxPkB64!: string;

  @IsString()
  @MinLength(32)
  @MaxLength(128)
  recipientSignedPrekeyBoxPkB64!: string;

  @IsISO8601()
  createdAt!: string;

  @IsArray()
  @ArrayMaxSize(16)
  @ValidateNested({ each: true })
  @Type(() => WrappedSenderKeyDto)
  items!: WrappedSenderKeyDto[];
}
