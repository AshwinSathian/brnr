import type { ChatTtlOption } from "@brnr/contracts";

/** One source for the timer's words (L6). */
export const TTL_LABEL: Record<ChatTtlOption, string> = {
  "1h": "1 hour",
  "4h": "4 hours",
  "24h": "24 hours",
  session: "Until you both leave",
};

/** What happens to messages under this timer. `endsAt` is endsAtLabel's phrase, once known. */
export function burnLine(ttl: ChatTtlOption, endsAt?: string): string {
  if (ttl !== "session") return `Messages burn ${TTL_LABEL[ttl]} after they're sent.`;
  return endsAt
    ? `Gone 10 minutes after you've both left, or when the chat ends ${endsAt}.`
    : "Gone 10 minutes after you've both left, or 24 hours after it starts.";
}

/** When `ms` is, as a phrase: "at 14:02", "tomorrow at 14:02", "Monday at 14:02". */
export function endsAtLabel(ms: number, now = Date.now()): string {
  const d = new Date(ms);
  const time = d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  const day = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const days = Math.round((day(d) - day(new Date(now))) / 86_400_000);
  if (days <= 0) return `at ${time}`;
  if (days === 1) return `tomorrow at ${time}`;
  return `${d.toLocaleDateString([], { weekday: "long" })} at ${time}`;
}
