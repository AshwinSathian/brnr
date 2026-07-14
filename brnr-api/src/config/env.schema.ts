import { MESSAGE_TTL_SEC, REDIS_PREFIX } from '@brnr/contracts';
import { z } from 'zod';
import { PUSH_DEFAULTS } from '../common/constants/push.constants';

const pemMultiline = z.preprocess((v) => {
  if (typeof v !== 'string') return v;
  return v.replace(/\\n/g, '\n');
}, z.string().min(1));

const zBool = (defaultValue: boolean) =>
  z.preprocess((v) => {
    if (typeof v === 'boolean') return v;
    if (typeof v === 'number') return v === 1;
    if (v == null) return defaultValue;
    if (typeof v !== 'string') return defaultValue;

    const s = v.trim().toLowerCase();
    if (s === '') return defaultValue;

    if (['true', '1', 'yes', 'y', 'on'].includes(s)) return true;
    if (['false', '0', 'no', 'n', 'off'].includes(s)) return false;

    return defaultValue;
  }, z.boolean());

export const envSchema = z
  .object({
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
     * HTTP CORS — comma-separated list of allowed browser origins.
     */
    ALLOWED_ORIGIN: z.string().default('https://brnr.ashwinsathian.com'),

    /**
     * WebSocket CORS — mobile clients use the native WS stack (no browser origin check),
     * so restricting this only affects web/browser clients. Default to the production
     * web domain; override in dev with ALLOWED_WS_ORIGIN=http://localhost:* etc.
     */
    ALLOWED_WS_ORIGIN: z.string().default('https://brnr.ashwinsathian.com'),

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

    /**
     * Push (Epic 4)
     */
    PUSH_ENABLED: zBool(false),
    PUSH_TTL_SEC: z.coerce
      .number()
      .int()
      .positive()
      .default(PUSH_DEFAULTS.ttlSec),

    // FCM HTTP v1 (Android)
    FCM_PROJECT_ID: z.string().min(1).optional(),
    FCM_CLIENT_EMAIL: z.string().min(1).optional(),
    FCM_PRIVATE_KEY: pemMultiline.optional(),

    // APNs Provider API (iOS)
    APNS_TEAM_ID: z.string().min(1).optional(),
    APNS_KEY_ID: z.string().min(1).optional(),
    APNS_PRIVATE_KEY_P8: pemMultiline.optional(),
    APNS_TOPIC: z.string().min(1).optional(),
    // Default false so production builds route to the live APNs endpoint without
    // explicit configuration. Set to true in development / Expo Go environments.
    APNS_USE_SANDBOX: z.coerce.boolean().default(false),
  })
  .superRefine((env, ctx) => {
    if (env.PUSH_TTL_SEC > MESSAGE_TTL_SEC) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['PUSH_TTL_SEC'],
        message: `PUSH_TTL_SEC must be <= MESSAGE_TTL_SEC (${MESSAGE_TTL_SEC})`,
      });
    }

    if (!env.PUSH_ENABLED) return;

    // In tests, never require real push credentials.
    // This keeps zero-cost unit tests isolated from developer machine env.
    if (env.NODE_ENV === 'test') return;

    const required: Array<keyof typeof env> = [
      'FCM_PROJECT_ID',
      'FCM_CLIENT_EMAIL',
      'FCM_PRIVATE_KEY',
      'APNS_TEAM_ID',
      'APNS_KEY_ID',
      'APNS_PRIVATE_KEY_P8',
      'APNS_TOPIC',
    ];

    for (const k of required) {
      if (!env[k]) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: [k],
          message: `Missing required env var when PUSH_ENABLED=true: ${String(k)}`,
        });
      }
    }
  });

export type Env = z.infer<typeof envSchema>;
