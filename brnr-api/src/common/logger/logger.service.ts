import { Injectable, LoggerService } from '@nestjs/common';
import pino, { type Logger as PinoLogger } from 'pino';

type LogMeta = Readonly<Record<string, unknown>>;

/**
 * BRNR Logging Policy (foundation guardrail)
 * - Never log message content (plaintext OR ciphertext).
 * - Never log request/response bodies for chat payloads.
 * - Log metadata only: IDs, timings, sizes, status codes, error codes.
 */
@Injectable()
export class AppLogger implements LoggerService {
  private readonly logger: PinoLogger;

  constructor() {
    this.logger = pino({
      level: process.env.LOG_LEVEL ?? 'info',
      base: undefined,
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
    });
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
