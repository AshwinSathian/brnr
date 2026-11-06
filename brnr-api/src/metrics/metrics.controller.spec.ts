import { isLocalScrape } from './metrics.controller';

describe('isLocalScrape', () => {
  it('allows a direct loopback scrape', () => {
    expect(isLocalScrape({ ip: '127.0.0.1', headers: {} })).toBe(true);
    expect(isLocalScrape({ ip: '::1', headers: {} })).toBe(true);
    expect(isLocalScrape({ ip: '::ffff:127.0.0.1', headers: {} })).toBe(true);
  });

  it('refuses anything that came through Cloudflare or another host', () => {
    expect(isLocalScrape({ ip: '127.0.0.1', headers: { 'cf-ray': 'x' } })).toBe(
      false,
    );
    expect(
      isLocalScrape({
        ip: '127.0.0.1',
        headers: { 'cf-connecting-ip': '1.1.1.1' },
      }),
    ).toBe(false);
    expect(isLocalScrape({ ip: '10.0.0.5', headers: {} })).toBe(false);
    expect(isLocalScrape({ ip: undefined, headers: {} })).toBe(false);
  });
});
