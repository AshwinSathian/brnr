import { describe, it, expect } from 'vitest';
import { deriveSafetyCode, formatSafetyCode, SAFETY_EMOJI_SET } from './safetyCode';

const PK_A = 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=';
const PK_B = 'BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB=';

describe('deriveSafetyCode', () => {
  it('is symmetric — deriveSafetyCode(pkA, pkB) equals deriveSafetyCode(pkB, pkA)', async () => {
    const codeAB = await deriveSafetyCode(PK_A, PK_B);
    const codeBA = await deriveSafetyCode(PK_B, PK_A);
    expect(codeAB).toEqual(codeBA);
  });

  it('returns an array of 6 emojis', async () => {
    const code = await deriveSafetyCode(PK_A, PK_B);
    expect(code).toHaveLength(6);
  });

  it('each emoji is from SAFETY_EMOJI_SET', async () => {
    const code = await deriveSafetyCode(PK_A, PK_B);
    for (const emoji of code) {
      expect(SAFETY_EMOJI_SET).toContain(emoji);
    }
  });

  it('different key pairs produce different codes', async () => {
    const PK_C = 'CCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCC=';
    const code1 = await deriveSafetyCode(PK_A, PK_B);
    const code2 = await deriveSafetyCode(PK_A, PK_C);
    expect(code1).not.toEqual(code2);
  });
});

describe('formatSafetyCode', () => {
  it('joins emojis with spaces', () => {
    expect(formatSafetyCode(['🔥', '❄️', '🌊'])).toBe('🔥 ❄️ 🌊');
  });
});
