import { clientIp, storageBucket } from './client-ip';

describe('storageBucket (ZSEC-1)', () => {
  it('groups IPv6 by /48 and leaves IPv4 alone', () => {
    const v6 = (ip: string) => storageBucket(clientIp('127.0.0.1', ip));
    expect(v6('2001:db8:1:aa::1')).toBe('2001:db8:1::/48');
    expect(v6('2001:0db8:0001:ff00:1:2:3:4')).toBe('2001:db8:1::/48');
    expect(v6('2001:db8::1')).toBe('2001:db8:0::/48');
    expect(v6('::1')).toBe('0:0:0::/48');
    expect(v6('1.2.3.4')).toBe('1.2.3.4');
    expect(storageBucket('unknown')).toBe('unknown');
  });
});
