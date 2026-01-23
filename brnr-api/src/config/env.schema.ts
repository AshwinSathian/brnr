import { REDIS_PREFIX } from '@brnr/contracts';
import { z } from 'zod';

export const envSchema = z.object({
  NODE_ENV: z
    .enum(['development', 'test', 'production'])
    .default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),

  /**
   * Guardrail: log metadata only. Keep level explicit to avoid verbose accidental dumps.
   */
  LOG_LEVEL: z
    .enum(['fatal', 'error', 'warn', 'info', 'debug'])
    .default('info'),

  JWT_ACCESS_SECRET: z.string().min(32),
  JWT_REFRESH_SECRET: z.string().min(32),

  // sane defaults for v1
  JWT_ACCESS_TTL_SEC: z.coerce
    .number()
    .int()
    .positive()
    .default(15 * 60), // 15m
  JWT_REFRESH_TTL_SEC: z.coerce
    .number()
    .int()
    .positive()
    .default(30 * 24 * 60 * 60), // 30d

  /**
   * Redis (Epic 2)
   */
  REDIS_URL: z.string().min(1),
  REDIS_KEY_PREFIX: z.string().min(1).default(REDIS_PREFIX),
});

export type Env = z.infer<typeof envSchema>;
