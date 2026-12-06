/**
 * The log's pure model: how messages group into runs, how far the contact has read, and what a
 * message's text is made of. No React here, so each rule has a unit test (logModel.test.ts).
 */
import type { ChatMessage } from "../../chat/state";

const GROUP_GAP_MS = 2 * 60 * 1000;

export type Row = { msg: ChatMessage; mine: boolean; isFirst: boolean; isLast: boolean; date?: string };

const sameDay = (a: Date, b: Date) => a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
function dateLabel(d: Date): string {
  const today = new Date();
  const yesterday = new Date(today);
  yesterday.setDate(today.getDate() - 1);
  if (sameDay(d, today)) return "Today";
  if (sameDay(d, yesterday)) return "Yesterday";
  return d.toLocaleDateString([], { weekday: "long", month: "long", day: "numeric" });
}

/** One row per message: a run is one sender's messages less than two minutes apart, on one day. */
export function buildRows(messages: ReadonlyArray<ChatMessage>, selfId: string): Row[] {
  return messages.map((msg, i) => {
    const prev = messages[i - 1];
    const next = messages[i + 1];
    const t = Date.parse(msg.createdAt);
    const date = !prev || !sameDay(new Date(msg.createdAt), new Date(prev.createdAt)) ? dateLabel(new Date(msg.createdAt)) : undefined;
    const near = (o: ChatMessage | undefined, dt: number) => !!o && o.senderDeviceId === msg.senderDeviceId && dt < GROUP_GAP_MS;
    const nextDate = next && !sameDay(new Date(next.createdAt), new Date(msg.createdAt));
    return {
      msg,
      mine: msg.senderDeviceId === selfId,
      isFirst: !!date || !near(prev, prev ? t - Date.parse(prev.createdAt) : 0),
      isLast: !!nextDate || !near(next, next ? Date.parse(next.createdAt) - t : 0),
      date,
    };
  });
}

/**
 * The log index up to which our messages count as seen: the contact read the message at
 * `seenId`, so everything before it too. -1 when nothing is seen or the id isn't here.
 */
export const seenThrough = (messages: ReadonlyArray<ChatMessage>, seenId: string | null): number =>
  seenId === null ? -1 : messages.findIndex((m) => m.messageId === seenId);

const segmenter = typeof Intl !== "undefined" && "Segmenter" in Intl ? new Intl.Segmenter(undefined, { granularity: "grapheme" }) : null;
const EMOJI = /^(?:\p{Extended_Pictographic}|\p{Regional_Indicator})/u;

/** One to three emoji and nothing else: shown large, without a bubble. */
export function isEmojiOnly(text: string | null): boolean {
  if (!text || !segmenter || text.length > 64) return false;
  let n = 0;
  for (const { segment } of segmenter.segment(text.trim())) {
    if (/^\s+$/u.test(segment)) continue;
    if (!EMOJI.test(segment) || ++n > 3) return false;
  }
  return n > 0;
}

export type Token = { text: string; href?: string };

const URLISH = /\bhttps?:\/\/[^\s<>"'`]+/giu;
const TRAILING = /[.,;:!?)\]}'"»”’]+$/u;

/** The text split into plain runs and http(s) links. Trailing punctuation stays text. */
export function linkTokens(text: string): Token[] {
  const out: Token[] = [];
  let at = 0;
  for (const m of text.matchAll(URLISH)) {
    let raw = m[0];
    // Keep a closing paren that closes one inside the link (Wikipedia-style).
    const tail = raw.match(TRAILING)?.[0] ?? "";
    let cut = tail.length;
    if (tail.startsWith(")") && (raw.slice(0, -tail.length).match(/\(/g)?.length ?? 0) > (raw.slice(0, -tail.length).match(/\)/g)?.length ?? 0)) cut--;
    raw = raw.slice(0, raw.length - cut);
    let href: string;
    try {
      const u = new URL(raw);
      if (u.protocol !== "http:" && u.protocol !== "https:") continue;
      href = u.href;
    } catch {
      continue; // not a URL after all: it stays text
    }
    const start = m.index;
    if (start > at) out.push({ text: text.slice(at, start) });
    // The text is where it goes, not what was typed: no bidi or look-alike letters (IDN as punycode).
    out.push({ text: href, href });
    at = start + raw.length;
  }
  if (at < text.length) out.push({ text: text.slice(at) });
  return out;
}
