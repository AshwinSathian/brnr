import { useEffect, useRef } from "react";
import type { ChatId, ChatTtlOption, KnockPayload } from "@brnr/contracts";
import { sealTo } from "@brnr/contracts/seal";
import { knock } from "../api/drops";
import { getSeat } from "../crypto/e2ee";
import type { InviteSecret } from "./chatCode";
import { forgetPending, getPending } from "./links";

/** What the person hears when a knock is refused for good, by the server's code. */
const REFUSED: Record<string, string> = {
  PAUSED: "Their contact link is paused, so they weren't told about this chat.",
  FULL: "Their contact link has too many waiting chats, so they weren't told about this one.",
  TOO_MANY: "Their contact link is busy, so they weren't told about this chat. Try again in an hour.",
  GONE: "Their contact link is closed, so they weren't told about this chat.",
};

export type KnockNotice = { message: string; kind: "success" | "error" };

/**
 * A chat started from a contact link (ContactPage) knocks once its invite exists: the invite and
 * the first message, sealed to the link's key, so only the link's owner can open them. A refusal
 * that won't change forgets the knock and says why; a network failure keeps it for the next
 * visit to this chat.
 */
export function useKnock(chatId: ChatId, invite: InviteSecret | null, ttl: ChatTtlOption | null, notify: (n: KnockNotice) => void): void {
  const tried = useRef<string | null>(null);
  useEffect(() => {
    if (!invite || !ttl || tried.current === invite.commitment) return;
    tried.current = invite.commitment;
    void (async () => {
      const pending = await getPending(chatId);
      if (!pending) return;
      const seat = await getSeat(chatId);
      if (!seat?.creator) return forgetPending(chatId);
      const payload: KnockPayload = {
        v: 1,
        code: chatId,
        ttl,
        commitment: invite.commitment,
        psk: invite.psk,
        ...(pending.note ? { note: pending.note } : {}),
      };
      try {
        await knock({
          dropId: pending.dropId,
          sealed: sealTo(pending.pk, JSON.stringify(payload), { kind: "alias", dropId: pending.dropId }),
          code: chatId,
          seatSecret: seat.secret,
        });
        await forgetPending(chatId);
        notify({ message: "They've been told. They join here when they open it.", kind: "success" });
      } catch (err) {
        const { status, code } = (err ?? {}) as { status?: number; code?: string };
        if (status === 409 && code === "KNOCKED") return forgetPending(chatId);
        if (status && status < 500 && code !== "RATE_LIMITED") {
          await forgetPending(chatId);
          return notify({ message: REFUSED[code ?? ""] ?? "Couldn't tell them about this chat. Send them the link instead.", kind: "error" });
        }
        tried.current = null;
        notify({ message: "Couldn't tell them yet. BRNR tries again when you come back to this chat.", kind: "error" });
      }
    })().catch(() => {
      tried.current = null;
    });
  }, [chatId, invite, ttl, notify]);
}
