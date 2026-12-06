import type { ChatTtlOption, DropTtlOption } from "@brnr/contracts";

/** One source for the timer's words (L6). */
export const TTL_LABEL: Record<ChatTtlOption, string> = {
  "1h": "1 hour",
  "4h": "4 hours",
  "24h": "24 hours",
  session: "Until you both leave",
};

/** Every chat ends 24 hours after it starts, whatever its timer (D6). */
export const BURN_CAP_HOURS = "Messages burn within 24 hours.";

/** What happens to messages under this timer. `endsAt` is endsAtLabel's phrase, once known. */
export function burnLine(ttl: ChatTtlOption, endsAt?: string): string {
  // Every message also burns when the chat ends, 24 hours after it starts (D6), so on the
  // 24-hour timer that end is what decides.
  if (ttl === "24h") return "Messages burn when the chat ends, 24 hours after it starts.";
  if (ttl !== "session") return `Messages burn ${TTL_LABEL[ttl]} after they're sent, or when the chat ends if that's sooner.`;
  return endsAt
    ? `Gone 10 minutes after you've both left, or when the chat ends ${endsAt}.`
    : "Gone 10 minutes after you've both left, or 24 hours after it starts.";
}

/** When `ms` is, as a phrase: "at 14:02", "yesterday at 14:02", "tomorrow at 14:02", "Monday at 14:02". */
export function endsAtLabel(ms: number, now = Date.now()): string {
  const d = new Date(ms);
  const time = d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  const day = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const days = Math.round((day(d) - day(new Date(now))) / 86_400_000);
  if (days === 0) return `at ${time}`;
  if (days === -1) return `yesterday at ${time}`;
  if (days === 1) return `tomorrow at ${time}`;
  return `${d.toLocaleDateString([], { weekday: "long" })} at ${time}`;
}

/** How long a request link or note lasts (docs/plans/drops). */
export const DROP_TTL_LABEL: Record<DropTtlOption, string> = { "10m": "10 minutes", "1h": "1 hour", "24h": "24 hours" };
