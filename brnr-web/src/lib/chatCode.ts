import { normalizeChatCode, type ChatId } from "@brnr/contracts";

/** The code in three groups of four, lowercase: `xxxx xxxx xxxx` (D4). */
export function formatChatCode(code: string): string {
  return (code.match(/.{1,4}/g) ?? [code]).join(" ");
}

/** The share link. The code rides in the fragment, which never leaves the browser (D5). */
export function chatLink(code: ChatId, origin = window.location.origin): string {
  return `${origin}/c#${code}`;
}

export { normalizeChatCode };
