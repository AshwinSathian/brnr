import { BadRequestException, ValidationPipe } from '@nestjs/common';
import {
  MAX_MESSAGE_BODY_LEN,
  MAX_MESSAGE_LEN,
  MessageBodyType,
} from '@brnr/contracts';
import { SendMessageDto } from './dto';

describe('SendMessageDto validation', () => {
  const pipe = new ValidationPipe({
    transform: true,
    whitelist: true,
    forbidNonWhitelisted: true,
  });

  const basePayload = {
    chatId: 'a1b2c3d4e5f6',
    createdAt: new Date().toISOString(),
    bodyType: MessageBodyType.Plaintext,
  };

  it('trims plaintext and accepts metadata', async () => {
    const whitespace = 'hello';
    const payload = {
      ...basePayload,
      body: `  ${whitespace}  `,
      plaintextLen: whitespace.length,
    };

    const result = (await pipe.transform(payload, {
      type: 'body',
      metatype: SendMessageDto,
    })) as SendMessageDto;

    expect(result.body.trim()).toBe(whitespace);
    expect(result.plaintextLen).toBe(whitespace.length);
  });

  it('rejects missing or empty plaintext', async () => {
    const emptyPayload = {
      ...basePayload,
      body: '   ',
    };

    await expect(
      pipe.transform(emptyPayload, {
        type: 'body',
        metatype: SendMessageDto,
      }),
    ).rejects.toThrow(BadRequestException);
  });

  it('rejects payloads that exceed the maximum length', async () => {
    const longPayload = {
      ...basePayload,
      body: 'a'.repeat(MAX_MESSAGE_BODY_LEN + 1),
    };

    await expect(
      pipe.transform(longPayload, {
        type: 'body',
        metatype: SendMessageDto,
      }),
    ).rejects.toThrow(BadRequestException);
  });

  it('rejects UUID chat ids', async () => {
    const payload = {
      ...basePayload,
      chatId: '00000000-0000-4000-8000-000000000000',
      body: 'hello',
    };

    await expect(
      pipe.transform(payload, {
        type: 'body',
        metatype: SendMessageDto,
      }),
    ).rejects.toThrow(BadRequestException);
  });
});
