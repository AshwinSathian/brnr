import type { ChatTtlOption } from "@brnr/contracts";
import { TTL_LABEL } from "../../lib/ttlCopy";

/**
 * The flame chip's words, as [wide, narrow] (A11Y-9): narrow headers (< 24rem) show the short
 * form, and the name always has the wide one. On 1 h and 4 h chats, messages burn long before
 * the chat ends, so it says when the next one goes (ZUX-3).
 */
export function chipWords(chatTtl: ChatTtlOption | null, endsIn: string | null, nextBurnIn: string | null): [string, string] {
  if (chatTtl === "1h" || chatTtl === "4h") {
    if (!nextBurnIn) return [`Messages burn after ${TTL_LABEL[chatTtl]}`, `${chatTtl === "1h" ? "1 h" : "4 h"} timer`];
    if (nextBurnIn.startsWith("Ends in ")) {
      const t = nextBurnIn.slice("Ends in ".length);
      return [`Next burns in ${t}`, `Next in ${t}`];
    }
    return ["Burning now", "Burning now"];
  }
  if (endsIn?.startsWith("Ends in ")) return [endsIn, endsIn.slice("Ends in ".length)];
  return [endsIn ?? "Ends", endsIn ?? "Ends"];
}
