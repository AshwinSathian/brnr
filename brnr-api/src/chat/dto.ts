import {
  BOX_PK_REGEX,
  CHAT_ID_REGEX,
  DELETE_TOKEN_MAX_LEN,
  DELETE_TOKEN_MIN_LEN,
  DELETE_TOKEN_SHA256_HEX_LEN,
  E2EE_PROTOCOL,
  MAX_E2EE_BODY_BYTES,
  MESSAGE_LEN_BUCKET_UPPER_BOUNDS,
  MessageBodyType,
  NICKNAME_MAX_LEN,
  sanitizeNickname,
  PARTICIPANT_ID_REGEX,
  SEAT_SECRET_REGEX,
} from '@brnr/contracts';
import {
  IsBoolean,
  IsEnum,
  IsISO8601,
  IsIn,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  MinLength,
  MaxLength,
  Matches,
  ValidateNested,
} from 'class-validator';
import { Transform, Type } from 'class-transformer';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

const DELETE_TOKEN_SHA256_HEX_REGEX = new RegExp(
  `^[a-f0-9]{${DELETE_TOKEN_SHA256_HEX_LEN}}$`,
);

/** The chat-scoped device (D3): its id is the participantId, and the seat binds its box key. */
export class E2eeDeviceDto {
  @ApiProperty({
    description:
      'Chat-scoped device id; also the participantId. A brnr-e2ee identifier.',
  })
  @IsString()
  @Matches(PARTICIPANT_ID_REGEX)
  deviceId!: string;

  @ApiProperty({
    description: 'X25519 box key: canonical base64url of 32 bytes.',
  })
  @IsString()
  @Matches(BOX_PK_REGEX)
  boxPk!: string;
}

export class ClientHelloDto {
  @ApiProperty({ description: 'JWT access token issued by the auth endpoint.' })
  @IsString()
  accessToken!: string;

  @ApiProperty({ description: 'Chat code (12-char Crockford base32).' })
  @IsString()
  @Matches(CHAT_ID_REGEX)
  chatId!: string;

  @ApiProperty({
    description:
      '"claim" may take a free seat (JoinPage tap); "rejoin" only uses an existing one.',
    enum: ['claim', 'rejoin'],
  })
  @IsIn(['claim', 'rejoin'])
  intent!: 'claim' | 'rejoin';

  @ApiProperty({
    description: "This browser's seat secret: 32 random bytes, base64url.",
  })
  @IsString()
  @Matches(SEAT_SECRET_REGEX)
  seatSecret!: string;

  @ApiProperty({
    description: 'E2EE protocol spoken by the client. Only 3 is accepted.',
    enum: [E2EE_PROTOCOL],
  })
  @IsIn([E2EE_PROTOCOL])
  e2eeProtocol!: typeof E2EE_PROTOCOL;

  @ApiProperty({ type: E2eeDeviceDto })
  @IsObject()
  @ValidateNested()
  @Type(() => E2eeDeviceDto)
  e2eeDevice!: E2eeDeviceDto;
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
      `Message body: the canonical JSON of one brnr-e2ee MessageV3 (at most ${MAX_E2EE_BODY_BYTES} bytes). ` +
      'bodyType must be e2ee; plaintext bodies are refused.',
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

export class PrekeyBundlePublishDto {
  @ApiProperty({ description: 'Envelope schema version.', enum: [3] })
  @IsIn([3])
  v!: 3;

  @ApiProperty({ description: 'Chat room identifier.' })
  @IsString()
  @Matches(CHAT_ID_REGEX)
  chatId!: string;

  @ApiProperty({
    description:
      "Participant ID of the creator's device publishing this bundle.",
  })
  @IsString()
  @Matches(PARTICIPANT_ID_REGEX)
  participantId!: string;

  @ApiProperty({
    description:
      'brnr-e2ee Bundle (v3). Parsed strictly by the gateway and bound to the seat.',
    type: Object,
  })
  @IsObject()
  bundle!: Record<string, unknown>;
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
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? sanitizeNickname(value) : value,
  )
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
