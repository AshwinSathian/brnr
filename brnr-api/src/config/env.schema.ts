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
    .default(24 * 60 * 60), // 24h: a burner never outlives its chats

  /**
   * HTTP CORS — comma-separated list of allowed browser origins.
   */
  ALLOWED_ORIGIN: z
    .string()
    .default(
      'https://chat.brnr.ashwinsathian.com,https://brnr.ashwinsathian.com',
    ),

  /**
   * WebSocket CORS — mobile clients use the native WS stack (no browser origin check),
   * so restricting this only affects web/browser clients. Default to the production
   * web domain; override in dev with ALLOWED_WS_ORIGIN=http://localhost:* etc.
   */
  ALLOWED_WS_ORIGIN: z
    .string()
    .default(
      'https://chat.brnr.ashwinsathian.com,https://brnr.ashwinsathian.com',
    ),

  /**
   * Redis (Epic 2)
   */
  REDIS_URL: z.string().min(1),
  REDIS_KEY_PREFIX: z.string().min(1).default(REDIS_PREFIX),

  /**
   * Report-bundle at-rest encryption key (AES-256-GCM, 32 bytes as 64 hex chars).
   * Report bundles are the first plaintext BRNR ever stores server-side — everything
   * else is opaque E2EE ciphertext — so they get their own encryption-at-rest layer
   * rather than relying on "Redis already holds ciphertext" like message storage does.
   * Generate with: node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
   */
  REPORT_BUNDLE_ENCRYPTION_KEY: z
    .string()
    .regex(/^[0-9a-fA-F]{64}$/, 'must be 64 hex chars (32 bytes)'),

  /** Session chats end this long after both seats go offline (D7). */
  SESSION_GRACE_SEC: z.coerce.number().int().positive().default(600),
});

export type Env = z.infer<typeof envSchema>;
