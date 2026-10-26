import { localRateHit } from './ws-rate';

describe('localRateHit', () => {
  it('limits per key within the window', () => {
    expect(localRateHit('t1:a', 1, 60_000, 0)).toBe(true);
    expect(localRateHit('t1:a', 1, 60_000, 1)).toBe(false);
    expect(localRateHit('t1:a', 1, 60_000, 60_001)).toBe(true);
  });

  it('stays bounded under many live keys by evicting the oldest', () => {
    const cap = 10;
    for (let i = 0; i < 50; i++) localRateHit(`t2:${i}`, 1, 60_000, 0, cap);
    // The newest key is still counted, so a second hit is refused...
    expect(localRateHit('t2:49', 1, 60_000, 1, cap)).toBe(false);
    // ...while the oldest was evicted and counts as fresh.
    expect(localRateHit('t2:0', 1, 60_000, 1, cap)).toBe(true);
  });
});
