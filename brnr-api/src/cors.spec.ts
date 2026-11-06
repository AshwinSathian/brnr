import { corsOptions } from './cors';

describe('corsOptions', () => {
  it('caches preflights for 10 minutes and allows only the given origins', () => {
    expect(corsOptions(['https://brnr.ashwinsathian.com'])).toMatchObject({
      origin: ['https://brnr.ashwinsathian.com'],
      maxAge: 600,
    });
  });

  it('lets test browsers name their own IP only outside production', () => {
    expect(corsOptions([], true).allowedHeaders).toEqual([
      'Content-Type',
      'Authorization',
    ]);
    expect(corsOptions([], false).allowedHeaders).toContain('CF-Connecting-IP');
  });
});
