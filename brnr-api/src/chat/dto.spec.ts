import { BadRequestException, ValidationPipe } from '@nestjs/common';
import {
  MAX_E2EE_BODY_BYTES,
  MessageBodyType,
  getLenBucket,
} from '@brnr/contracts';
import {
  ClientHelloDto,
  PrekeyBundlePublishDto,
  PrekeyBundleRequestDto,
  SendMessageDto,
  SetNicknameDto,
} from './dto';

describe('SendMessageDto validation', () => {
  const pipe = new ValidationPipe({
    transform: true,
    whitelist: true,
    forbidNonWhitelisted: true,
  });

  const basePayload = {
    chatId: 'a1b2c3d4e5f6',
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

  // The DTO caps every body at the E2EE cap; the gateway applies the
  // tighter plaintext cap per bodyType (chat.gateway.spec.ts).
  it('rejects payloads that exceed the maximum length', async () => {
    const longPayload = {
      ...basePayload,
      body: 'a'.repeat(MAX_E2EE_BODY_BYTES + 1),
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

  const hello = {
    accessToken: 'token',
    chatId: 'a1b2c3d4e5f6',
    intent: 'claim',
    seatSecret: 'A'.repeat(43),
    e2eeProtocol: 2,
    e2eeDeviceBundle: { v: 2 },
  };

  it('accepts the v2 hello: intent, seat secret and a bundle', async () => {
    await expect(
      pipe.transform(hello, { type: 'body', metatype: ClientHelloDto }),
    ).resolves.toMatchObject({ intent: 'claim' });
  });

  it('refuses old hello fields, a bad intent, seat secret or protocol, and a hex-only code alphabet miss', async () => {
    for (const bad of [
      { ...hello, participantId: 'pA1_b2C3d4E5f6G7' },
      { ...hello, deviceId: '00000000-0000-4000-8000-000000000000' },
      { ...hello, chatTtl: '1h' },
      { ...hello, intent: 'take' },
      { ...hello, seatSecret: 'short' },
      { ...hello, e2eeProtocol: 1 },
      { ...hello, chatId: 'a1b2c3d4e5fu' },
      { ...hello, e2eeDeviceBundle: undefined },
    ]) {
      await expect(
        pipe.transform(bad, { type: 'body', metatype: ClientHelloDto }),
      ).rejects.toThrow(BadRequestException);
    }
  });

  // Bundle contents are checked by brnr-e2ee in the gateway, not by class-validator.
  it('accepts a v2 prekey publish envelope and rejects v1', async () => {
    const payload = {
      v: 2,
      chatId: 'a1b2c3d4e5f6',
      participantId: 'from_AbCdEfGhIjKlMn',
      bundle: { v: 2 },
    };
    const result = (await pipe.transform(payload, {
      type: 'body',
      metatype: PrekeyBundlePublishDto,
    })) as PrekeyBundlePublishDto;
    expect(result.participantId).toBe(payload.participantId);
    await expect(
      pipe.transform(
        { ...payload, v: 1 },
        { type: 'body', metatype: PrekeyBundlePublishDto },
      ),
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

describe('SetNicknameDto sanitising (SEC-9)', () => {
  const pipe = new ValidationPipe({
    transform: true,
    whitelist: true,
    forbidNonWhitelisted: true,
  });
  const base = {
    chatId: 'a1b2c3d4e5f6',
    participantId: '00000000-0000-4000-8000-000000000001',
  };
  const cases: Array<[string, string, string]> = [
    ['plain', 'Sam', 'Sam'],
    ['right-to-left override', 'Sam‮evil', 'Samevil'],
    ['bidi isolates', '⁦Sam⁩', 'Sam'],
    ['zero-width space and joiner', 'S​a‍m', 'Sam'],
    ['byte order mark', '﻿Sam', 'Sam'],
    ['control characters', 'Sa\u0000m\u0007', 'Sam'],
    ['line breaks become one space', 'Sam\nfrom\r\nwork', 'Sam from work'],
    ['line and paragraph separators', 'Sam  ', 'Sam'],
    ['tabs and runs of spaces', '  Sam \t  B  ', 'Sam B'],
    ['only hidden characters clears it', '​‮', ''],
    ['emoji and accents stay', 'Zoë 🔥', 'Zoë 🔥'],
  ];
  for (const [name, input, want] of cases) {
    it(name, async () => {
      const r = (await pipe.transform(
        { ...base, nickname: input },
        { type: 'body', metatype: SetNicknameDto },
      )) as SetNicknameDto;
      expect(r.nickname).toBe(want);
    });
  }
});
