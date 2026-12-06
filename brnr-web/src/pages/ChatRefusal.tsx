import React, { useEffect, useRef } from "react";
import { Ban, Flame, KeyRound, LogOut, MonitorSmartphone, SearchX, Users } from "lucide-react";
import type { ChatEndReason } from "@brnr/contracts";
import { Button } from "../components/ui/Button";
import { formatChatCode } from "../lib/chatCode";
import type { Refusal } from "../lib/refusal";

type Copy = { icon: React.ReactNode; title: string; body?: string };

/** A chat that burned: its flame starts lit on the ended screen and cools. */
const burned = (r: Refusal) => r.kind === "ended" && r.reason !== "left" && r.reason !== "frozen";

const ENDED_LINE: Record<ChatEndReason, string> = {
  expired: "Its time ran out.",
  left: "You both left.",
  absent: "You were both away for 10 minutes.",
  wiped: "Our server deleted every message in it.",
  frozen: "No one can rejoin with this link.",
  limit: "It reached its usage limit.",
};

function copyFor(r: Refusal): Copy {
  switch (r.kind) {
    case "not_found":
      return { icon: <SearchX size={40} />, title: "This chat doesn't exist.", body: "It may have ended. Ask whoever sent the link for a new one." };
    case "gone":
      return { icon: <SearchX size={40} />, title: "This chat is gone.", body: "It ended, and our server has deleted it." };
    case "full":
      return { icon: <Users size={40} />, title: "This chat already has two people." };
    case "not_seated":
      return { icon: <MonitorSmartphone size={40} />, title: "This chat is tied to the browser you joined it in.", body: "Open it there." };
    case "session_lost":
      return {
        icon: <KeyRound size={40} />,
        title: "This chat can't continue here.",
        body: "This browser no longer has the keys for it. They won't be told. Start a new chat and send them the new link.",
      };
    case "other_tab":
      return { icon: <MonitorSmartphone size={40} />, title: "This chat is open in another tab." };
    case "moved":
      return { icon: <MonitorSmartphone size={40} />, title: "Moved to another tab." };
    case "left":
      return { icon: <LogOut size={40} />, title: "You left the chat.", body: "You can't come back to it. It burns when they leave too, or when its time runs out." };
    case "ended":
      if (r.reason === "wiped" && r.by)
        return {
          icon: <Flame size={40} />,
          title: r.by === "you" ? "You wiped this chat." : "They wiped this chat.",
          body: ENDED_LINE.wiped,
        };
      if (r.reason === "frozen" && r.by)
        return {
          icon: <Ban size={40} />,
          title: r.by === "you" ? "You blocked this chat." : "They blocked this chat.",
          body: ENDED_LINE.frozen,
        };
      return { icon: r.reason === "left" ? <LogOut size={40} /> : <Flame size={40} />, title: "This chat burned.", body: ENDED_LINE[r.reason] };
  }
}

type Props = {
  refusal: Refusal;
  /** The chat this tab was in: an ended or left chat shows its code struck through. */
  chatId?: string;
  onStartNew: () => void;
  /** "Use it here", for a chat open in another tab. */
  onTakeOver?: () => void;
};

/** One screen per reason this tab can't be in a chat. Focus lands on the heading. */
export function ChatRefusal({ refusal, chatId, onStartNew, onTakeOver }: Props): React.ReactElement {
  const h1 = useRef<HTMLHeadingElement>(null);
  useEffect(() => h1.current?.focus(), [refusal]);
  const c = copyFor(refusal);
  return (
    <main className={refusal.kind === "ended" ? "center-screen ended-screen" : "center-screen"}>
      {/* A designed close: the brand, what happened, one way on. */}
      <p className="wordmark ended-wordmark" translate="no" aria-hidden="true">BRNR</p>
      <span className="ended-icon" aria-hidden="true" data-ember={burned(refusal) || undefined}>
        {c.icon}
      </span>
      {/* The last thing the chat was is its code: struck, and cooling with the flame. */}
      {chatId && (refusal.kind === "ended" || refusal.kind === "left") && (
        <p className="mono ended-code" translate="no" data-ember={burned(refusal) || undefined}>
          <span className="sr-only">Chat code </span>
          <s>{formatChatCode(chatId)}</s>
        </p>
      )}
      <h1 ref={h1} tabIndex={-1} className="ended-title">
        {c.title}
      </h1>
      {c.body && <p className="body-text ended-body">{c.body}</p>}
      {(refusal.kind === "other_tab" || refusal.kind === "moved") && onTakeOver ? (
        <Button onClick={onTakeOver}>Use it here</Button>
      ) : (
        <Button onClick={onStartNew}>Start a new chat</Button>
      )}
    </main>
  );
}
