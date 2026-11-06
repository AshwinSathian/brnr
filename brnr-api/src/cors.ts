import type { CorsOptions } from '@nestjs/common/interfaces/external/cors-options.interface';

/** Browsers may cache a preflight for 10 min, so each authed call doesn't re-preflight (WQ-4). */
export const CORS_MAX_AGE_SEC = 600;

export function corsOptions(origins: string[]): CorsOptions {
  return {
    origin: origins,
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization'],
    maxAge: CORS_MAX_AGE_SEC,
  };
}
