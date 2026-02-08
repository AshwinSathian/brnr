import {
  CHAT_ID_REGEX,
  MAX_MESSAGE_LEN,
  MessageBodyType,
} from '@brnr/contracts';
import {
  IsEnum,
  IsISO8601,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  Min,
  MaxLength,
  Matches,
} from 'class-validator';

export class ClientHelloDto {
  @IsString()
  accessToken!: string;

  @IsUUID()
  deviceId!: string;

  @IsString()
  @Matches(CHAT_ID_REGEX)
  chatId!: string;

  @IsOptional()
  @IsISO8601()
  since?: string;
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
  @IsInt()
  @Min(0)
  @Max(MAX_MESSAGE_LEN)
  plaintextLen?: number;

  @IsEnum(MessageBodyType)
  bodyType!: MessageBodyType;

  @IsString()
  @Matches(/\S/)
  @MaxLength(MAX_MESSAGE_LEN)
  body!: string;
}

export class DeleteMessageDto {
  @IsString()
  @Matches(CHAT_ID_REGEX)
  chatId!: string;

  @IsUUID()
  messageId!: string;
}
