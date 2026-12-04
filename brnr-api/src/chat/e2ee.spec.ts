import { MAX_E2EE_BODY_BYTES } from '@brnr/contracts';
import { createE2ee, LIMITS } from 'brnr-e2ee';
import { e2ee, isAcceptableE2eeBody, parsedBundle } from './e2ee';

const lib = createE2ee();
const CHAT = 'abcdefghjkmn';

const creator = lib.generateIdentity(crypto.randomUUID());
const joiner = lib.generateIdentity(crypto.randomUUID());
const prekey = lib.generatePrekey({ conversationId: CHAT, prekeyId: 1 });
const bundle = lib.buildBundle({ device: creator, prekey });
const invite = lib.createInvite({ conversationId: CHAT, bundle, prekey });

/**
 * The joiner's founding message to the creator, canonical, as the client sends it. `ad`
 * overrides fields of its AD afterwards (encrypt refuses a mismatched AD), as a forger would.
 */
function body(
  ad: Partial<{
    conversationId: string;
    senderDeviceId: string;
    recipientDeviceId: string;
  }> = {},
): string {
  const state = lib.initiateSession({
    conversationId: CHAT,
    self: joiner,
    peerBundle: bundle,
    ...invite,
  });
  const { message } = lib.encrypt({
    state,
    plaintext: new TextEncoder().encode('hi'),
    ad: {
      conversationId: CHAT,
      senderDeviceId: joiner.deviceId,
      recipientDeviceId: creator.deviceId,
    },
  });
  return lib.canonicalJson({ ...message, ad: { ...message.ad, ...ad } });
}

describe('isAcceptableE2eeBody (SPEC §7.3, §12, §16 item 9)', () => {
  const ok = body();
  const accept = (b: string, recipient: string | null = creator.deviceId) =>
    isAcceptableE2eeBody(b, CHAT, joiner.deviceId, recipient);

  it('the cap equals the library MAX_WIRE_BYTES, 16384', () => {
    expect(MAX_E2EE_BODY_BYTES).toBe(LIMITS.MAX_WIRE_BYTES);
    expect(MAX_E2EE_BODY_BYTES).toBe(16384);
  });

  it('accepts a canonical MessageV3 for this chat, sender and recipient', () => {
    expect(accept(ok)).toBe(true);
  });

  const reordered = JSON.stringify(
    Object.fromEntries(Object.entries(JSON.parse(ok) as object).reverse()),
  );
  it.each([
    ['re-indented JSON', JSON.stringify(JSON.parse(ok), null, 1)],
    ['reordered keys', reordered],
    ['trailing space', ok + ' '],
    [
      'another conversation in the AD',
      body({ conversationId: 'zzzzzzzzzzzz' }),
    ],
    ['another sender in the AD', body({ senderDeviceId: creator.deviceId })],
    [
      'another recipient in the AD',
      body({ recipientDeviceId: 'someone-else-0001' }),
    ],
    ['garbage', 'hello'],
    [
      'a 1.x-shaped body',
      JSON.stringify({ v: 2, suite: 'x25519-xchacha20poly1305-sha256-v2' }),
    ],
    ['a valid body padded past the cap', ok + ' '.repeat(MAX_E2EE_BODY_BYTES)],
  ])('rejects %s', (_name, b) => {
    expect(reordered).not.toBe(ok);
    expect(accept(b)).toBe(false);
  });

  it('rejects any body when there is no other seat (recipient null)', () => {
    expect(accept(ok, null)).toBe(false);
  });

  // No valid MessageV3 reaches 16384 bytes (worst case 13926, SPEC §15), so the boundary is
  // pinned by whether the parser runs: at the cap the size check lets it through, one byte over
  // it doesn't.
  it('lets a body of exactly 16384 bytes reach the parser, and stops 16385 before it', () => {
    const parse = jest.spyOn(e2ee, 'parseMessage');
    try {
      expect(accept('x'.repeat(MAX_E2EE_BODY_BYTES))).toBe(false);
      expect(parse).toHaveBeenCalledTimes(1);
      expect(accept('x'.repeat(MAX_E2EE_BODY_BYTES + 1))).toBe(false);
      expect(parse).toHaveBeenCalledTimes(1);
      // Bytes, not UTF-16 units: 8193 two-byte chars are 16386 bytes.
      expect(accept('é'.repeat(8193))).toBe(false);
      expect(parse).toHaveBeenCalledTimes(1);
    } finally {
      parse.mockRestore();
    }
  });
});

describe('parsedBundle (SPEC §5.2)', () => {
  const seat = { participantId: creator.deviceId, boxPk: creator.boxPk };

  it('accepts a valid bundle for the seat', () => {
    expect(parsedBundle(bundle, seat)).toEqual(bundle);
  });

  const { kemEk: _kemEk, ...missing } = bundle;
  it.each([
    ['a missing field', missing],
    ['an extra field', { ...bundle, otp: 1 }],
    ['v: 2', { ...bundle, v: 2 }],
    [
      'another suite',
      { ...bundle, suite: 'x25519-xchacha20poly1305-sha256-v2' },
    ],
    ['not an object', 'bundle'],
  ])('rejects %s', (_name, raw) => {
    expect(parsedBundle(raw, seat)).toBeNull();
  });

  it("rejects a bundle whose deviceId isn't the seat's participant", () => {
    expect(
      parsedBundle(bundle, { ...seat, participantId: joiner.deviceId }),
    ).toBeNull();
  });

  it("rejects a bundle whose boxPk isn't the seat's box key", () => {
    expect(parsedBundle(bundle, { ...seat, boxPk: joiner.boxPk })).toBeNull();
  });
});
