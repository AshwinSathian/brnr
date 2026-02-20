import { BadRequestException, ValidationPipe } from '@nestjs/common';
import {
  PARTICIPANT_ID_REGEX,
  MAX_MESSAGE_BODY_LEN,
  MessageBodyType,
  getLenBucket,
} from '@brnr/contracts';
import { ClientHelloDto, KeyShareDto, KeyShareRequestDto, SendMessageDto } from './dto';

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

  it('accepts bucket metadata without exact plaintext length', async () => {
    const payload = {
      ...basePayload,
      body: 'hello',
      plaintextLenBucket: getLenBucket(5),
    };

    const result = (await pipe.transform(payload, {
      type: 'body',
      metatype: SendMessageDto,
    })) as SendMessageDto;

    expect(result.plaintextLen).toBeUndefined();
    expect(result.plaintextLenBucket).toBe(getLenBucket(5));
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

describe('Participant id validation', () => {
  const pipe = new ValidationPipe({
    transform: true,
    whitelist: true,
    forbidNonWhitelisted: true,
  });

  it('accepts participantId in client hello', async () => {
    const payload = {
      accessToken: 'token',
      deviceId: '00000000-0000-4000-8000-000000000000',
      chatId: 'a1b2c3d4e5f6',
      participantId: 'pA1_b2C3d4E5f6G7',
    };
    expect(PARTICIPANT_ID_REGEX.test(payload.participantId)).toBe(true);

    const result = (await pipe.transform(payload, {
      type: 'body',
      metatype: ClientHelloDto,
    })) as ClientHelloDto;

    expect(result.participantId).toBe(payload.participantId);
  });

  it('requires requesterParticipantId for keyshare requests', async () => {
    const payload = {
      v: 1,
      chatId: 'a1b2c3d4e5f6',
      requesterParticipantId: 'rqst_AbCdEfGhIjKlMn',
      neededChatEpoch: 1,
      neededSenderDeviceId: '00000000-0000-4000-8000-000000000001',
      neededSenderKeyId: 'sender-key-1',
    };

    const result = (await pipe.transform(payload, {
      type: 'body',
      metatype: KeyShareRequestDto,
    })) as KeyShareRequestDto;

    expect(result.requesterParticipantId).toBe(payload.requesterParticipantId);
  });

  it('requires participant ids for keyshare payload routing', async () => {
    const payload = {
      v: 1,
      chatId: 'a1b2c3d4e5f6',
      fromParticipantId: 'from_AbCdEfGhIjKlMn',
      toParticipantId: 'to__AbCdEfGhIjKlMn',
      senderIdentityBoxPkB64: 'A'.repeat(32),
      recipientSignedPrekeyBoxPkB64: 'B'.repeat(32),
      createdAt: new Date().toISOString(),
      items: [
        {
          chatEpoch: 1,
          senderDeviceId: '00000000-0000-4000-8000-000000000001',
          senderKeyId: 'sender-key-1',
          nonceB64: 'N'.repeat(16),
          ciphertextB64: 'C'.repeat(16),
        },
      ],
    };

    const result = (await pipe.transform(payload, {
      type: 'body',
      metatype: KeyShareDto,
    })) as KeyShareDto;

    expect(result.fromParticipantId).toBe(payload.fromParticipantId);
    expect(result.toParticipantId).toBe(payload.toParticipantId);
  });
});
