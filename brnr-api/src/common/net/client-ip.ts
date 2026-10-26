import { normalizeIp } from '@nestjs/throttler';
import { isIP } from 'node:net';

/**
 * The real client IP for rate limiting.
 *
 * Production traffic arrives through cloudflared on loopback, so the socket
 * address is the same for every user. Cloudflare's `CF-Connecting-IP` is
 * trusted only when the peer is loopback: the API binds to 127.0.0.1, so
 * only cloudflared (or this machine) can set it. IPv6 is grouped by /64.
 */
export function clientIp(
  remote: string | undefined,
  cfHeader: unknown,
): string {
  const peer = normalizeIp(remote ?? '');
  if (peer === '::1' || peer.startsWith('127.')) {
    const cf = typeof cfHeader === 'string' ? cfHeader.trim() : '';
    if (isIP(cf)) return normalizeIp(cf);
  }
  return peer || 'unknown';
}
