import {
  CHAT_ID_REGEX,
  CHAT_TTL_OPTIONS,
  DELETE_TOKEN_MAX_LEN,
  DELETE_TOKEN_MIN_LEN,
  DELETE_TOKEN_SHA256_HEX_LEN,
  E2EE_PROTOCOL,
  MAX_E2EE_BODY_BYTES,
  MESSAGE_LEN_BUCKET_UPPER_BOUNDS,
  MAX_MESSAGE_BODY_LEN,
  MessageBodyType,
  NICKNAME_MAX_LEN,
  ONE_TIME_PREKEYS_PUBLISH_MAX_COUNT,
  ONE_TIME_PREKEYS_PUBLISH_MIN_COUNT,
  PARTICIPANT_ID_REGEX,
} from '@brnr/contracts';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsBoolean,
  IsEnum,
  IsISO8601,
  IsIn,
  IsInt,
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

  @ApiProperty({
    description: 'E2EE protocol spoken by the client. Only 2 is accepted.',
    enum: [E2EE_PROTOCOL],
  })
  @IsIn([E2EE_PROTOCOL])
  e2eeProtocol!: typeof E2EE_PROTOCOL;

  @ApiPropertyOptional({
    description:
      '@brnr/e2ee DeviceBundleV2 without an OTP. Parsed strictly and signature-checked by the gateway.',
    type: Object,
  })
  @IsOptional()
  @IsObject()
  e2eeDeviceBundle?: Record<string, unknown>;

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
    description:
      'Bucketed plaintext length. The exact length is never sent — clients pad ' +
      'ciphertext up to this bucket, so ciphertext size does not reveal exact plaintext length.',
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
    description:
      `Message body. Plaintext (at most ${MAX_MESSAGE_BODY_LEN} characters) or, for bodyType e2ee, ` +
      `the canonical JSON of one @brnr/e2ee MessageV2 (at most ${MAX_E2EE_BODY_BYTES} bytes).`,
    minLength: 1,
    maxLength: MAX_E2EE_BODY_BYTES,
  })
  @IsString()
  @MinLength(1)
  @Matches(/\S/, {
    message: 'body must contain at least one non-whitespace character',
  })
  @MaxLength(MAX_E2EE_BODY_BYTES)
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

  @ApiProperty({
    description: 'UUID of the burn-after-reading message that was opened.',
  })
  @IsUUID()
  messageId!: string;
}

class PrekeyBundlePayloadDto {
  @ApiProperty({ description: 'Envelope schema version.', enum: [2] })
  @IsIn([2])
  v!: 2;

  @ApiProperty({ description: 'Chat room identifier.' })
  @IsString()
  @Matches(CHAT_ID_REGEX)
  chatId!: string;

  @ApiProperty({
    description: 'Participant ID of the device publishing this bundle.',
  })
  @IsString()
  @Matches(PARTICIPANT_ID_REGEX)
  participantId!: string;

  @ApiProperty({
    description:
      '@brnr/e2ee DeviceBundleV2 without an OTP. Parsed strictly and signature-checked by the gateway.',
    type: Object,
  })
  @IsObject()
  bundle!: Record<string, unknown>;
}

export class PrekeyBundlePublishDto extends PrekeyBundlePayloadDto {}

export class PrekeyBundleRequestDto {
  @ApiProperty({ description: 'Envelope schema version.', enum: [1] })
  @IsIn([1])
  v!: 1;

  @ApiProperty({ description: 'Chat room identifier.' })
  @IsString()
  @Matches(CHAT_ID_REGEX)
  chatId!: string;

  @ApiProperty({
    description: 'Participant ID of the device requesting a bundle.',
  })
  @IsString()
  @Matches(PARTICIPANT_ID_REGEX)
  requesterParticipantId!: string;

  @ApiProperty({
    description: 'Participant ID of the device whose bundle is requested.',
  })
  @IsString()
  @Matches(PARTICIPANT_ID_REGEX)
  targetParticipantId!: string;
}

class OneTimePrekeyPublicDto {
  @ApiProperty({ description: 'One-time prekey id from the device counter.' })
  @IsInt()
  @Min(1)
  @Max(2 ** 31 - 1)
  otpId!: number;

  @ApiProperty({
    description: 'X25519 public key, canonical base64url (32 bytes).',
  })
  @IsString()
  @Matches(/^[A-Za-z0-9_-]{43}$/)
  pk!: string;
}

export class OneTimePrekeysPublishDto {
  @ApiProperty({ description: 'Envelope schema version.', enum: [2] })
  @IsIn([2])
  v!: 2;

  @ApiProperty({ description: 'Chat room identifier.' })
  @IsString()
  @Matches(CHAT_ID_REGEX)
  chatId!: string;

  @ApiProperty({
    description:
      'Participant ID of the device publishing these one-time prekeys.',
  })
  @IsString()
  @Matches(PARTICIPANT_ID_REGEX)
  participantId!: string;

  @ApiProperty({
    description:
      'Batch of one-time prekeys, bounded to prevent an unbounded pool dump.',
    minItems: ONE_TIME_PREKEYS_PUBLISH_MIN_COUNT,
    maxItems: ONE_TIME_PREKEYS_PUBLISH_MAX_COUNT,
    type: [OneTimePrekeyPublicDto],
  })
  @ArrayMinSize(ONE_TIME_PREKEYS_PUBLISH_MIN_COUNT)
  @ArrayMaxSize(ONE_TIME_PREKEYS_PUBLISH_MAX_COUNT)
  @ValidateNested({ each: true })
  @Type(() => OneTimePrekeyPublicDto)
  otps!: OneTimePrekeyPublicDto[];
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

export class SetNicknameDto {
  @ApiProperty({ description: 'Chat room identifier.' })
  @IsString()
  @Matches(CHAT_ID_REGEX)
  chatId!: string;

  @ApiProperty({ description: "The caller's own participantId in this chat." })
  @IsString()
  @Matches(PARTICIPANT_ID_REGEX)
  participantId!: string;

  @ApiProperty({
    description:
      'Chat-scoped display nickname. Empty string clears a previously-set nickname.',
    maxLength: NICKNAME_MAX_LEN,
  })
  @IsString()
  @MaxLength(NICKNAME_MAX_LEN)
  nickname!: string;
}

export class MessageSeenDto {
  @ApiProperty({ description: 'Chat room identifier.' })
  @IsString()
  @Matches(CHAT_ID_REGEX)
  chatId!: string;

  @ApiProperty({
    description: 'UUID of the message being acknowledged as seen.',
  })
  @IsUUID()
  messageId!: string;

  @ApiProperty({ description: 'ISO-8601 timestamp when the message was seen.' })
  @IsISO8601()
  seenAt!: string;
}
