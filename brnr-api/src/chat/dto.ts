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
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

const DELETE_TOKEN_SHA256_HEX_REGEX = new RegExp(
  `^[a-f0-9]{${DELETE_TOKEN_SHA256_HEX_LEN}}$`,
);

class DeviceBundleCapabilitiesDto {
  @ApiPropertyOptional({ description: 'Device supports E2EE v2 (Double Ratchet).' })
  @IsOptional()
  @IsBoolean()
  supportsE2EEv2?: boolean;
}

class DeviceKeyBundleDto {
  @ApiProperty({ description: 'Bundle schema version.', enum: [1] })
  @IsIn([1])
  v!: 1;

  @ApiProperty({ description: 'Stable device UUID.' })
  @IsUUID()
  deviceId!: string;

  @ApiProperty({ description: 'Ed25519 identity signing public key (base64).' })
  @IsString()
  @MinLength(32)
  @MaxLength(128)
  identitySignPkB64!: string;

  @ApiProperty({ description: 'X25519 identity boxing public key (base64).' })
  @IsString()
  @MinLength(32)
  @MaxLength(128)
  identityBoxPkB64!: string;

  @ApiProperty({ description: 'X25519 signed pre-key boxing public key (base64).' })
  @IsString()
  @MinLength(32)
  @MaxLength(128)
  signedPrekeyBoxPkB64!: string;

  @ApiProperty({ description: 'Signature over the signed pre-key (base64).' })
  @IsString()
  @MinLength(32)
  @MaxLength(128)
  signedPrekeySigB64!: string;

  @ApiProperty({ description: 'ISO-8601 creation timestamp for this key bundle.' })
  @IsISO8601()
  createdAt!: string;

  @ApiPropertyOptional({ type: DeviceBundleCapabilitiesDto })
  @IsOptional()
  @IsObject()
  @ValidateNested()
  @Type(() => DeviceBundleCapabilitiesDto)
  capabilities?: DeviceBundleCapabilitiesDto;

  @ApiPropertyOptional({
    description: 'Signature payload version used when signing this bundle.',
    enum: [
      E2eeDeviceBundleSigPayloadVersion.LegacyV1,
      E2eeDeviceBundleSigPayloadVersion.V1_1,
    ],
  })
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
  @ApiProperty({ description: 'JWT access token issued by the auth endpoint.' })
  @IsString()
  accessToken!: string;

  @ApiProperty({ description: 'Stable device UUID.' })
  @IsUUID()
  deviceId!: string;

  @ApiProperty({ description: 'Chat room identifier (alphanumeric slug).' })
  @IsString()
  @Matches(CHAT_ID_REGEX)
  chatId!: string;

  @ApiProperty({ description: 'Ephemeral participant ID for this session.' })
  @IsString()
  @Matches(PARTICIPANT_ID_REGEX)
  participantId!: string;

  @ApiPropertyOptional({
    description:
      'Replay messages created after this ISO-8601 timestamp (used for reconnect).',
  })
  @IsOptional()
  @IsISO8601()
  since?: string;

  @ApiPropertyOptional({ type: DeviceKeyBundleDto })
  @IsOptional()
  @IsObject()
  @ValidateNested()
  @Type(() => DeviceKeyBundleDto)
  e2eeDeviceBundle?: DeviceKeyBundleDto;

  @ApiPropertyOptional({
    description:
      'Desired chat TTL in seconds. Server stores messages for this duration after the room empties.',
    enum: CHAT_TTL_OPTIONS,
  })
  @IsOptional()
  @IsIn([...CHAT_TTL_OPTIONS])
  chatTtl?: (typeof CHAT_TTL_OPTIONS)[number];
}

export class SendMessageDto {
  @ApiProperty({ description: 'Target chat room identifier.' })
  @IsString()
  @Matches(CHAT_ID_REGEX)
  chatId!: string;

  @ApiPropertyOptional({
    description: 'Client-generated UUID for idempotent delivery.',
  })
  @IsUUID()
  @IsOptional()
  clientMessageId?: string;

  @ApiProperty({ description: 'ISO-8601 client-side creation timestamp.' })
  @IsISO8601()
  createdAt!: string;

  @ApiPropertyOptional({
    description: `SHA-256 hex digest of the delete token. Enables per-message deletion. Length: ${DELETE_TOKEN_SHA256_HEX_LEN} hex chars.`,
  })
  @IsOptional()
  @IsString()
  @Matches(DELETE_TOKEN_SHA256_HEX_REGEX)
  @MinLength(DELETE_TOKEN_SHA256_HEX_LEN)
  @MaxLength(DELETE_TOKEN_SHA256_HEX_LEN)
  deleteTokenHash?: string;

  @ApiPropertyOptional({
    description: 'Actual plaintext length (before encryption). Used for metadata analysis prevention.',
    minimum: 0,
    maximum: MAX_MESSAGE_LEN,
  })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(MAX_MESSAGE_LEN)
  plaintextLen?: number;

  @ApiPropertyOptional({
    description: 'Bucketed plaintext length to further reduce metadata leakage.',
    enum: MESSAGE_LEN_BUCKET_UPPER_BOUNDS,
  })
  @IsOptional()
  @IsIn(MESSAGE_LEN_BUCKET_UPPER_BOUNDS)
  plaintextLenBucket?: number;

  @ApiPropertyOptional({
    description: 'Message encoding type.',
    enum: MessageBodyType,
  })
  @IsOptional()
  @IsEnum(MessageBodyType)
  bodyType?: MessageBodyType;

  @ApiProperty({
    description: 'Message body. Plaintext or encrypted ciphertext depending on bodyType.',
    minLength: 1,
    maxLength: MAX_MESSAGE_BODY_LEN,
  })
  @IsString()
  @MinLength(1)
  @Matches(/\S/, {
    message: 'body must contain at least one non-whitespace character',
  })
  @MaxLength(MAX_MESSAGE_BODY_LEN)
  body!: string;

  @ApiPropertyOptional({
    description:
      'When true, the recipient must acknowledge receipt; the server then deletes ' +
      'the message and broadcasts a tombstone to all participants.',
  })
  @IsOptional()
  @IsBoolean()
  burnAfterReading?: boolean;
}

export class DeleteMessageDto {
  @ApiProperty({ description: 'Chat room containing the message.' })
  @IsString()
  @Matches(CHAT_ID_REGEX)
  chatId!: string;

  @ApiProperty({ description: 'UUID of the message to delete.' })
  @IsUUID()
  messageId!: string;

  @ApiPropertyOptional({
    description:
      'Raw delete token (pre-image of the hash stored at send time). Required when the message was sent with a deleteTokenHash.',
    minLength: DELETE_TOKEN_MIN_LEN,
    maxLength: DELETE_TOKEN_MAX_LEN,
  })
  @IsOptional()
  @IsString()
  @MinLength(DELETE_TOKEN_MIN_LEN)
  @MaxLength(DELETE_TOKEN_MAX_LEN)
  deleteToken?: string;
}

export class MessageBurnDto {
  @ApiProperty({ description: 'Chat room containing the message.' })
  @IsString()
  @Matches(CHAT_ID_REGEX)
  chatId!: string;

  @ApiProperty({ description: 'UUID of the burn-after-reading message that was opened.' })
  @IsUUID()
  messageId!: string;
}

class PrekeyBundlePayloadDto {
  @ApiProperty({ description: 'Protocol version.', enum: [2] })
  @IsIn([2])
  v!: 2;

  @ApiProperty({ description: 'Chat room identifier.' })
  @IsString()
  @Matches(CHAT_ID_REGEX)
  chatId!: string;

  @ApiProperty({ description: 'Participant ID of the device publishing this bundle.' })
  @IsString()
  @Matches(PARTICIPANT_ID_REGEX)
  participantId!: string;

  @ApiProperty({ type: DeviceKeyBundleDto })
  @IsObject()
  @ValidateNested()
  @Type(() => DeviceKeyBundleDto)
  bundle!: DeviceKeyBundleDto;
}

export class PrekeyBundlePublishDto extends PrekeyBundlePayloadDto {}

export class PrekeyBundleRequestDto {
  @ApiProperty({ description: 'Protocol version.', enum: [2] })
  @IsIn([2])
  v!: 2;

  @ApiProperty({ description: 'Chat room identifier.' })
  @IsString()
  @Matches(CHAT_ID_REGEX)
  chatId!: string;

  @ApiProperty({ description: 'Participant ID of the device requesting a bundle.' })
  @IsString()
  @Matches(PARTICIPANT_ID_REGEX)
  requesterParticipantId!: string;

  @ApiProperty({ description: 'Participant ID of the device whose bundle is requested.' })
  @IsString()
  @Matches(PARTICIPANT_ID_REGEX)
  targetParticipantId!: string;
}

export class TypingDto {
  @ApiProperty({ description: 'Chat room identifier.' })
  @IsString()
  @Matches(CHAT_ID_REGEX)
  chatId!: string;

  @ApiProperty({ description: 'Participant ID of the typing user.' })
  @IsString()
  @Matches(PARTICIPANT_ID_REGEX)
  participantId!: string;
}

export class MessageSeenDto {
  @ApiProperty({ description: 'Chat room identifier.' })
  @IsString()
  @Matches(CHAT_ID_REGEX)
  chatId!: string;

  @ApiProperty({ description: 'UUID of the message being acknowledged as seen.' })
  @IsUUID()
  messageId!: string;

  @ApiProperty({ description: 'ISO-8601 timestamp when the message was seen.' })
  @IsISO8601()
  seenAt!: string;
}
