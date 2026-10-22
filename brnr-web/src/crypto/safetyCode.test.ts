import { createE2ee } from '@brnr/e2ee';
import { brnrSafetyNumber } from '@brnr/contracts';
import { describe, it, expect } from 'vitest';
import { formatSafetyCode, formatSafetyEmojis, SAFETY_EMOJI_SET, safetyCodeFromGroups } from './safetyCode';

const e2ee = createE2ee();
const a = e2ee.generateDeviceIdentity('dev-a');
const b = e2ee.generateDeviceIdentity('dev-b');
const groups = (x: typeof a, y: typeof a) => brnrSafetyNumber(e2ee, x, y).groups;

describe('safety code (SPEC §12, plan §8 step 6a)', () => {
  it('both sides see the same 12 groups', () => {
    expect(groups(a, b)).toEqual(groups(b, a));
    expect(groups(a, b)).toHaveLength(12);
    for (const g of groups(a, b)) expect(g).toMatch(/^\d{5}$/);
  });

  it('a different peer key gives a different code', () => {
    const c = e2ee.generateDeviceIdentity('dev-b');
    expect(groups(a, c)).not.toEqual(groups(a, b));
  });

  it('emojis are decoration derived from the first six groups', () => {
    const code = safetyCodeFromGroups(groups(a, b));
    expect(code.emojis).toHaveLength(6);
    expect(code.emojis).toEqual(code.digitGroups.slice(0, 6).map((g) => SAFETY_EMOJI_SET[Number(g) % SAFETY_EMOJI_SET.length]));
  });

  it('formats 3 rows of 4 groups and joins emojis with spaces', () => {
    expect(formatSafetyCode(safetyCodeFromGroups(groups(a, b))).split('\n')).toHaveLength(3);
    expect(formatSafetyEmojis(['🔥', '❄️', '🌊'])).toBe('🔥 ❄️ 🌊');
  });
});
