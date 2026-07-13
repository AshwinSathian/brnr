import { BadRequestException, ValidationPipe } from '@nestjs/common';
import {
  PARTICIPANT_ID_REGEX,
  MAX_MESSAGE_BODY_LEN,
  DEVICE_BUNDLE_SIG_PAYLOAD_TAG,
  MessageBodyType,
  getLenBucket,
} from '@brnr/contracts';
import {
  ClientHelloDto,
  PrekeyBundlePublishDto,
  PrekeyBundleRequestDto,
  SendMessageDto,
} from './dto';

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

  it('trims plaintext', async () => {
    const whitespace = 'hello';
    const payload = {
      ...basePayload,
      body: `  ${whitespace}  `,
    };

    const result = (await pipe.transform(payload, {
      type: 'body',
      metatype: SendMessageDto,
    })) as SendMessageDto;

    expect(result.body.trim()).toBe(whitespace);
  });

  it('accepts bucketed plaintext length metadata', async () => {
    const payload = {
      ...basePayload,
      body: 'hello',
      plaintextLenBucket: getLenBucket(5),
    };

    const result = (await pipe.transform(payload, {
      type: 'body',
      metatype: SendMessageDto,
    })) as SendMessageDto;

    expect(result.plaintextLenBucket).toBe(getLenBucket(5));
  });

  it('rejects an exact plaintextLen field — only the bucket is accepted', async () => {
    const payload = {
      ...basePayload,
      body: 'hello',
      plaintextLen: 5,
    };

    await expect(
      pipe.transform(payload, {
        type: 'body',
        metatype: SendMessageDto,
      }),
    ).rejects.toThrow(BadRequestException);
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

  it('validates prekey publish payloads', async () => {
    const payload = {
      v: 1,
      chatId: 'a1b2c3d4e5f6',
      participantId: 'from_AbCdEfGhIjKlMn',
      bundle: {
        v: 1,
        deviceId: '00000000-0000-4000-8000-000000000001',
        identitySignPkB64: 'A'.repeat(32),
        identityBoxPkB64: 'B'.repeat(32),
        signedPrekeyBoxPkB64: 'C'.repeat(32),
        signedPrekeySigB64: 'D'.repeat(32),
        createdAt: new Date().toISOString(),
        bundleSigPayloadV: DEVICE_BUNDLE_SIG_PAYLOAD_TAG,
      },
    };

    const result = (await pipe.transform(payload, {
      type: 'body',
      metatype: PrekeyBundlePublishDto,
    })) as PrekeyBundlePublishDto;

    expect(result.participantId).toBe(payload.participantId);
    expect(result.bundle.bundleSigPayloadV).toBe(DEVICE_BUNDLE_SIG_PAYLOAD_TAG);
  });

  it('rejects a device key bundle missing bundleSigPayloadV', async () => {
    const payload = {
      v: 1,
      chatId: 'a1b2c3d4e5f6',
      participantId: 'from_AbCdEfGhIjKlMn',
      bundle: {
        v: 1,
        deviceId: '00000000-0000-4000-8000-000000000001',
        identitySignPkB64: 'A'.repeat(32),
        identityBoxPkB64: 'B'.repeat(32),
        signedPrekeyBoxPkB64: 'C'.repeat(32),
        signedPrekeySigB64: 'D'.repeat(32),
        createdAt: new Date().toISOString(),
        // bundleSigPayloadV intentionally omitted — must be rejected, it's required.
      },
    };

    await expect(
      pipe.transform(payload, {
        type: 'body',
        metatype: PrekeyBundlePublishDto,
      }),
    ).rejects.toThrow(BadRequestException);
  });

  it('rejects a device key bundle signed under an unrecognized payload tag', async () => {
    const payload = {
      v: 1,
      chatId: 'a1b2c3d4e5f6',
      participantId: 'from_AbCdEfGhIjKlMn',
      bundle: {
        v: 1,
        deviceId: '00000000-0000-4000-8000-000000000001',
        identitySignPkB64: 'A'.repeat(32),
        identityBoxPkB64: 'B'.repeat(32),
        signedPrekeyBoxPkB64: 'C'.repeat(32),
        signedPrekeySigB64: 'D'.repeat(32),
        createdAt: new Date().toISOString(),
        bundleSigPayloadV: 'device_bundle_unknown',
      },
    };

    await expect(
      pipe.transform(payload, {
        type: 'body',
        metatype: PrekeyBundlePublishDto,
      }),
    ).rejects.toThrow(BadRequestException);
  });

  it('validates prekey bundle request routing payloads', async () => {
    const payload = {
      v: 1,
      chatId: 'a1b2c3d4e5f6',
      requesterParticipantId: 'rqst_AbCdEfGhIjKlMn',
      targetParticipantId: 'targ_AbCdEfGhIjKlMn',
    };

    const result = (await pipe.transform(payload, {
      type: 'body',
      metatype: PrekeyBundleRequestDto,
    })) as PrekeyBundleRequestDto;

    expect(result.requesterParticipantId).toBe(payload.requesterParticipantId);
    expect(result.targetParticipantId).toBe(payload.targetParticipantId);
  });
});
