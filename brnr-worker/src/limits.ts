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

/** The request without the client's IP, for handing to a room, which must never see it. */
export function withoutIp(request: Request): Request {
  const headers = new Headers(request.headers);
  headers.delete("cf-connecting-ip");
  return new Request(request, { headers });
}

/** Refused before any room is touched: never fall back to a shared key (Auth decision). */
export function missingIp(): Response {
  return Response.json({ error: "no client address" }, { status: 503 });
}
