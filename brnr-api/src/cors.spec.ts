import { corsOptions } from './cors';

describe('corsOptions', () => {
  it('caches preflights for 10 minutes and allows only the given origins', () => {
    expect(corsOptions(['https://brnr.ashwinsathian.com'])).toMatchObject({
      origin: ['https://brnr.ashwinsathian.com'],
      maxAge: 600,
    });
  });
});
