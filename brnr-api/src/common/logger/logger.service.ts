import { Inject, Injectable, LoggerService, Optional } from '@nestjs/common';
import { CHAT_ID_REGEX } from '@brnr/contracts';
import { createHmac, randomBytes } from 'node:crypto';
import pino, { type DestinationStream, type Logger as PinoLogger } from 'pino';

type LogMeta = Readonly<Record<string, unknown>>;

/** DI token for a test log sink; production writes to stdout. */
export const LOG_DESTINATION = 'LOG_DESTINATION';

// Per-process key: the same chat reads as the same cid within one run (so
// logs stay useful) but cids can't be joined across restarts or reversed.
const BOOT_KEY = randomBytes(32);

/** Short, unlinkable stand-in for a chat code in logs. */
export function cid(chatId: string): string {
  return createHmac('sha256', BOOT_KEY)
    .update(chatId)
    .digest('hex')
    .slice(0, 10);
}

/**
 * ponytail: top-level fields only; a code inside a nested object, the message string or a
 * stack trace is not redacted. Every call site passes codes as top-level `chatId`. Hash with
 * an unanchored code regex over the formatted line if that ever changes.
 *
 * Replaces chat codes with `cid`s. Keys named `chatId`/`*ChatId` become
 * `cid`/`*Cid`; any other top-level string that is exactly a chat code
 * (e.g. a `code` field) is hashed in place.
 */
export function redactChatIds(
  obj: Record<string, unknown>,
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(obj)) {
    const isCode = typeof value === 'string' && CHAT_ID_REGEX.test(value);
    if (/chatId$/i.test(key)) {
      const name = key === 'chatId' ? 'cid' : key.replace(/ChatId$/, 'Cid');
      out[name] = typeof value === 'string' ? cid(value) : value;
    } else {
      out[key] = isCode ? cid(value) : value;
    }
  }
  return out;
}

/**
 * BRNR Logging Policy (foundation guardrail)
 * - Never log message content (plaintext OR ciphertext).
 * - Never log request/response bodies for chat payloads.
 * - Never log a chat code: it is the only secret needed to join a chat.
 * - Log metadata only: IDs, timings, sizes, status codes, error codes.
 */
@Injectable()
export class AppLogger implements LoggerService {
  private readonly logger: PinoLogger;

  constructor(
    @Optional() @Inject(LOG_DESTINATION) destination?: DestinationStream,
  ) {
    this.logger = pino(
      {
        level: process.env.LOG_LEVEL ?? 'info',
        base: undefined,
        formatters: { log: redactChatIds },
        redact: {
          paths: [
            // Defensive redaction in case future code accidentally passes these keys.
            '*.body',
            '*.message',
            '*.content',
            '*.ciphertext',
            '*.ct',
            'req.body',
            'res.body',
          ],
          remove: true,
        },
      },
      destination,
    );
  }

  log(message: string, meta?: LogMeta) {
    this.logger.info(meta ?? {}, message);
  }

  warn(message: string, meta?: LogMeta) {
    this.logger.warn(meta ?? {}, message);
  }

  error(message: string, trace?: string, meta?: LogMeta) {
    this.logger.error({ ...(meta ?? {}), trace }, message);
  }

  debug(message: string, meta?: LogMeta) {
    this.logger.debug(meta ?? {}, message);
  }
}
