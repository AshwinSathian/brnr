/**
 * The only file that reads the client's IP (scripts/guards.mjs). The IP keys rate limits on
 * Cloudflare's side and is never stored, logged or passed to a room.
 */

/** The rate-limit key for a request: the IPv4 address, or the IPv6 /48. Null when Cloudflare sent no IP. */
export function ipKey(request: Request): string | null {
  const ip = request.headers.get("cf-connecting-ip")?.trim();
  if (!ip) return null;
  if (!ip.includes(":")) return ip;
  return ipv6Prefix48(ip);
}

/** The first three groups of an IPv6 address, expanded, so one /48 shares one key. */
function ipv6Prefix48(ip: string): string {
  const [head = "", tail = ""] = ip.split("::");
  const left = head ? head.split(":") : [];
  const right = tail ? tail.split(":") : [];
  const groups = ip.includes("::")
    ? [...left, ...Array<string>(Math.max(0, 8 - left.length - right.length)).fill("0"), ...right]
    : left;
  return groups
    .slice(0, 3)
    .map((g) => (g || "0").toLowerCase().replace(/^0+(?=.)/, ""))
    .join(":");
}

/**
 * The socket upgrade a room gets: the URL, the Upgrade header and the offered subprotocols (which
 * carry the seat's proof), nothing else. An allowlist, not
 * a blocklist: Cloudflare also sends the IP as X-Forwarded-For and X-Real-IP, and the
 * country, ray id and user agent identify a client too. A room must never see any of them.
 */
export function withoutIp(request: Request): Request {
  const headers: Record<string, string> = { upgrade: "websocket" };
  const protocols = request.headers.get("sec-websocket-protocol");
  if (protocols) headers["sec-websocket-protocol"] = protocols;
  return new Request(request.url, { headers });
}

/** Refused before any room is touched: never fall back to a shared key (Auth decision). */
export function missingIp(): Response {
  return Response.json({ error: "no client address" }, { status: 503 });
}
