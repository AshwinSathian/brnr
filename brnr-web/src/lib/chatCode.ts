import { CHAT_TTL_OPTIONS, normalizeChatCode, type ChatId, type ChatTtlOption } from "@brnr/contracts";

/** The code in three groups of four, lowercase: `xxxx xxxx xxxx` (D4). */
export function formatChatCode(code: string): string {
  return (code.match(/.{1,4}/g) ?? [code]).join(" ");
}

/**
 * The creator's invite (brnr-e2ee SPEC §5.3): a commitment to its bundle and the psk. A bearer
 * secret: it rides only in the link's fragment and never reaches the server or a log (§16 item 3).
 */
export type InviteSecret = Readonly<{ commitment: string; psk: string }>;

/**
 * The share link: `/c#<code>.<ttl>.<commitment>.<psk>`. Browsers never send the fragment (D5).
 * The timer follows the code so the invite page can show it with no network call (UX-10); the
 * server's timer is the one that counts. base64url has no `.`, so the fields split cleanly.
 */
export function chatLink(
  code: ChatId,
  ttl: ChatTtlOption | null = null,
  invite: InviteSecret | null = null,
  origin = window.location.origin,
): string {
  const tail = invite ? `.${ttl ?? ""}.${invite.commitment}.${invite.psk}` : ttl ? `.${ttl}` : "";
  return `${origin}/c#${code}${tail}`;
}

const isTtl = (s: string): s is ChatTtlOption => (CHAT_TTL_OPTIONS as readonly string[]).includes(s);

/** Canonical base64url of 32 bytes: 43 chars, and the last one leaves the 2 spare bits zero. */
const B64U_32 = /^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$/;

/**
 * A pasted link, a fragment or a typed code: the code, the timer it claims (display only) and
 * the invite, or null for a missing, cut or damaged one (old links and bare codes have none).
 * Whitespace (wrapped links) and sentence punctuation around a pasted link are ignored.
 */
export function parseInvite(
  input: string,
): { code: ChatId; ttl: ChatTtlOption | null; invite: InviteSecret | null } | null {
  const raw = input
    .slice(input.lastIndexOf("#") + 1)
    .replace(/\s/g, "")
    .replace(/[.,;:!?)\]'"]+$/, "")
    .replace(/^[(['"]+/, "");
  const [codePart = "", ttlPart = "", commitment = "", psk = "", ...rest] = raw.split(".");
  const code = normalizeChatCode(codePart);
  if (!code) return null;
  const ttl = isTtl(ttlPart) ? ttlPart : null;
  const ok = rest.length === 0 && B64U_32.test(commitment) && B64U_32.test(psk) && commitment !== psk;
  return { code, ttl, invite: ok ? { commitment, psk } : null };
}
