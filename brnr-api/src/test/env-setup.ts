/**
 * Baseline env vars required by envSchema (JWT_ACCESS_SECRET,
 * JWT_REFRESH_SECRET, REDIS_URL, REPORT_BUNDLE_ENCRYPTION_KEY have no
 * schema default — see env.schema.ts) for any spec that boots
 * ConfigModule.forRoot({ validate: envSchema.parse }).
 *
 * Wired in via jest's `setupFiles`, so this runs once per test file before
 * that file's own code — every spec gets these without duplicating the
 * block by hand. `??=` preserves any value a specific spec deliberately
 * sets before this would otherwise run, and lets a spec override afterward
 * for its own scenarios (e.g. push.service.spec.ts's PUSH_* toggles).
 */
process.env.NODE_ENV ??= 'test';
process.env.JWT_ACCESS_SECRET ??= 'x'.repeat(32);
process.env.JWT_REFRESH_SECRET ??= 'y'.repeat(32);
process.env.REDIS_URL ??= 'redis://unused';
process.env.REDIS_KEY_PREFIX ??= 'brnr:';
process.env.REPORT_BUNDLE_ENCRYPTION_KEY ??= 'a'.repeat(64);
