import { ExecutionContext, Injectable } from '@nestjs/common';
import { ThrottlerGuard } from '@nestjs/throttler';
import { clientIp } from '../net/client-ip';

/** Global HTTP limit. Throttler v6 `ttl` is milliseconds. */
export const DEFAULT_THROTTLE = [{ ttl: 60_000, limit: 120 }];

/** Rate limits keyed on the real client IP instead of the tunnel's loopback. */
@Injectable()
export class CfThrottlerGuard extends ThrottlerGuard {
  /**
   * APP_GUARD also runs on gateway handlers, where the "request" is a Socket
   * with no ip: every user would share one bucket per event. WebSockets are
   * limited in the gateway instead (common/ws-rate.ts).
   */
  protected shouldSkip(context: ExecutionContext): Promise<boolean> {
    return Promise.resolve(context.getType() !== 'http');
  }

  protected getTracker(req: {
    ip?: string;
    headers?: Record<string, unknown>;
  }): Promise<string> {
    return Promise.resolve(clientIp(req.ip, req.headers?.['cf-connecting-ip']));
  }
}
