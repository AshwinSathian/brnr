import { describe, it, expect } from 'vitest';
import { deriveSafetyCode, formatSafetyCode, formatSafetyEmojis, SAFETY_EMOJI_SET } from './safetyCode';

const PK_A = 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=';
const PK_B = 'BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB=';

describe('deriveSafetyCode', () => {
  it('is symmetric — deriveSafetyCode(pkA, pkB) equals deriveSafetyCode(pkB, pkA)', () => {
    const codeAB = deriveSafetyCode(PK_A, PK_B);
    const codeBA = deriveSafetyCode(PK_B, PK_A);
    expect(codeAB).toEqual(codeBA);
  });

  it('returns 12 canonical digit groups and 6 decorative emojis', () => {
    const code = deriveSafetyCode(PK_A, PK_B);
    expect(code.digitGroups).toHaveLength(12);
    expect(code.emojis).toHaveLength(6);
  });

  it('each emoji is from SAFETY_EMOJI_SET and derived from the digit groups', () => {
    const code = deriveSafetyCode(PK_A, PK_B);
    for (const emoji of code.emojis) {
      expect(SAFETY_EMOJI_SET).toContain(emoji);
    }
    const expectedEmojis = code.digitGroups
      .slice(0, 6)
      .map((group) => SAFETY_EMOJI_SET[Number(group) % SAFETY_EMOJI_SET.length]);
    expect(code.emojis).toEqual(expectedEmojis);
  });

  it('different key pairs produce different codes', () => {
    const PK_C = 'CCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCC=';
    const code1 = deriveSafetyCode(PK_A, PK_B);
    const code2 = deriveSafetyCode(PK_A, PK_C);
    expect(code1).not.toEqual(code2);
  });
});

describe('formatSafetyCode / formatSafetyEmojis', () => {
  it('formatSafetyCode renders the canonical digit groups as 3 rows of 4', () => {
    const code = deriveSafetyCode(PK_A, PK_B);
    const rows = formatSafetyCode(code).split('\n');
    expect(rows).toHaveLength(3);
  });

  it('formatSafetyEmojis joins emojis with spaces', () => {
    expect(formatSafetyEmojis(['🔥', '❄️', '🌊'])).toBe('🔥 ❄️ 🌊');
  });
});
