import { CHAT_TTL_OPTIONS, normalizeChatCode, type ChatId, type ChatTtlOption } from "@brnr/contracts";

/** The code in three groups of four, lowercase: `xxxx xxxx xxxx` (D4). */
export function formatChatCode(code: string): string {
  return (code.match(/.{1,4}/g) ?? [code]).join(" ");
}

/**
 * The share link. The code rides in the fragment, which never leaves the browser (D5). The
 * timer follows it so the invite page can show it with no network call (UX-10); the server's
 * timer is the one that counts.
 */
export function chatLink(code: ChatId, ttl: ChatTtlOption | null = null, origin = window.location.origin): string {
  return `${origin}/c#${code}${ttl ? `.${ttl}` : ""}`;
}

const isTtl = (s: string): s is ChatTtlOption => (CHAT_TTL_OPTIONS as readonly string[]).includes(s);

/** A pasted link, a fragment or a typed code, as the code and the timer it claims (display only). */
export function parseInvite(input: string): { code: ChatId; ttl: ChatTtlOption | null } | null {
  const raw = input.slice(input.lastIndexOf("#") + 1);
  const dot = raw.lastIndexOf(".");
  const suffix = dot >= 0 ? raw.slice(dot + 1) : "";
  const code = normalizeChatCode(dot >= 0 ? raw.slice(0, dot) : raw);
  return code ? { code, ttl: isTtl(suffix) ? suffix : null } : null;
}
