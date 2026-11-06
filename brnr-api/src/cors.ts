import type { CorsOptions } from '@nestjs/common/interfaces/external/cors-options.interface';

/** Browsers may cache a preflight for 10 min, so each authed call doesn't re-preflight (WQ-4). */
export const CORS_MAX_AGE_SEC = 600;

/**
 * Outside production the test browsers send their own CF-Connecting-IP (the API trusts it only
 * from a loopback peer, as from cloudflared), so each e2e context has its own rate budget.
 */
export function corsOptions(
  origins: string[],
  production = process.env.NODE_ENV === 'production',
): CorsOptions {
  return {
    origin: origins,
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: production
      ? ['Content-Type', 'Authorization']
      : ['Content-Type', 'Authorization', 'CF-Connecting-IP'],
    maxAge: CORS_MAX_AGE_SEC,
  };
}
