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

/**
 * The bucket for storage budgets: IPv6 by /48, so a home /56 or a hosting /48 is one bucket,
 * not 256 or 65,536 of them (ZSEC-1). IPv4 and 'unknown' as they are.
 * ponytail: carrier users sharing a /48 share its budget too; it is sized for that.
 */
export function storageBucket(ip: string): string {
  if (!ip.includes(':')) return ip;
  const [head = '', tail = ''] = ip.replace(/\/\d+$/, '').split('::');
  const h = head ? head.split(':') : [];
  const t = tail ? tail.split(':') : [];
  const groups = [
    ...h,
    ...Array<string>(8 - h.length - t.length).fill('0'),
    ...t,
  ];
  return `${groups
    .slice(0, 3)
    .map((g) => parseInt(g, 16).toString(16))
    .join(':')}::/48`;
}
