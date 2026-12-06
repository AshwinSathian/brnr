/**
 * Web Push for contact links (docs/plans/drops/PLAN.md): an empty push, signed with VAPID
 * (RFC 8292), to each endpoint the link's owner registered. No payload, so the push service learns
 * nothing but that a push happened; the service worker shows a fixed "someone knocked" notice.
 * Endpoints were checked against PUSH_HOST_SUFFIXES when they were registered.
 */

function b64u(bytes: Uint8Array): string {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromB64u(text: string): Uint8Array {
  const b64 = text.replace(/-/g, "+").replace(/_/g, "/");
  return Uint8Array.from(atob(b64 + "=".repeat((4 - (b64.length % 4)) % 4)), (c) => c.charCodeAt(0));
}

export type Vapid = Readonly<{ publicKey: string; privateKey: string; subject: string }>;

/** VAPID settings when all three are set and well formed, else null (push is then off). */
export function vapidFrom(env: { VAPID_PUBLIC_KEY?: string; VAPID_PRIVATE_KEY?: string; VAPID_SUBJECT?: string }): Vapid | null {
  const { VAPID_PUBLIC_KEY: publicKey, VAPID_PRIVATE_KEY: privateKey, VAPID_SUBJECT: subject } = env;
  if (!publicKey || !privateKey || !subject || !/^[A-Za-z0-9_-]{87}$/.test(publicKey) || !/^[A-Za-z0-9_-]{43}$/.test(privateKey))
    return null;
  if (!subject.startsWith("mailto:") && !subject.startsWith("https://")) return null;
  return { publicKey, privateKey, subject };
}

async function signingKey(v: Vapid): Promise<CryptoKey> {
  const pub = fromB64u(v.publicKey);
  const jwk: JsonWebKey = {
    kty: "EC",
    crv: "P-256",
    d: v.privateKey,
    x: b64u(pub.subarray(1, 33)),
    y: b64u(pub.subarray(33, 65)),
  };
  return crypto.subtle.importKey("jwk", jwk, { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
}

/** The VAPID JWT for one push service origin, valid 12 hours. */
export async function vapidJwt(v: Vapid, audience: string, nowMs = Date.now()): Promise<string> {
  const enc = (o: unknown) => b64u(new TextEncoder().encode(JSON.stringify(o)));
  const unsigned = `${enc({ typ: "JWT", alg: "ES256" })}.${enc({ aud: audience, exp: Math.floor(nowMs / 1000) + 12 * 3600, sub: v.subject })}`;
  const sig = await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, await signingKey(v), new TextEncoder().encode(unsigned));
  return `${unsigned}.${b64u(new Uint8Array(sig))}`;
}

/**
 * Sends one empty push to each endpoint, all at once, each with a 5 s limit. Returns the
 * endpoints the push service says are gone (404, 410), for the caller to forget.
 */
export async function pushAll(v: Vapid, endpoints: string[]): Promise<string[]> {
  const gone: string[] = [];
  await Promise.all(
    endpoints.map(async (endpoint) => {
      try {
        const jwt = await vapidJwt(v, new URL(endpoint).origin);
        const r = await fetch(endpoint, {
          method: "POST",
          headers: { TTL: "86400", Urgency: "high", Authorization: `vapid t=${jwt}, k=${v.publicKey}`, "content-length": "0" },
          signal: AbortSignal.timeout(5_000),
        });
        if (r.status === 404 || r.status === 410) gone.push(endpoint);
        await r.body?.cancel();
      } catch {
        // A push that fails is lost; the owner sees the knock next time they open their links.
      }
    }),
  );
  return gone;
}
