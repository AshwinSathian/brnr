import React, { useEffect, useRef } from "react";
import { Ban, Flame, KeyRound, LogOut, MonitorSmartphone, SearchX, Users } from "lucide-react";
import type { ChatEndReason } from "@brnr/contracts";
import { Button } from "../components/ui/Button";
import type { Refusal } from "../lib/refusal";

type Copy = { icon: React.ReactNode; title: string; body?: string };

const ENDED_LINE: Record<ChatEndReason, string> = {
  expired: "Its time ran out.",
  left: "You both left.",
  absent: "You were both away for 10 minutes.",
  wiped: "Every message is gone from our server.",
  frozen: "No one can rejoin with this link.",
};

function copyFor(r: Refusal): Copy {
  switch (r.kind) {
    case "not_found":
      return { icon: <SearchX size={40} />, title: "No chat with that code.", body: "Check it with your contact." };
    case "gone":
      return { icon: <SearchX size={40} />, title: "This chat is gone.", body: "It ended, or BRNR restarted and lost it." };
    case "full":
      return { icon: <Users size={40} />, title: "This chat already has two people." };
    case "not_seated":
      return { icon: <MonitorSmartphone size={40} />, title: "This chat is tied to the browser you joined it in.", body: "Open it there." };
    case "identity":
      return {
        icon: <KeyRound size={40} />,
        title: "Your contact's keys changed.",
        body: "In BRNR that only happens if someone swapped in their own keys, so this chat is closed. Start a new chat and compare safety numbers.",
      };
    case "other_tab":
      return { icon: <MonitorSmartphone size={40} />, title: "This chat is open in another tab." };
    case "moved":
      return { icon: <MonitorSmartphone size={40} />, title: "Moved to another tab." };
    case "ended":
      if (r.reason === "wiped" && r.by)
        return {
          icon: <Flame size={40} />,
          title: r.by === "you" ? "You wiped this chat" : "Your contact wiped this chat",
          body: ENDED_LINE.wiped,
        };
      if (r.reason === "frozen" && r.by)
        return {
          icon: <Ban size={40} />,
          title: r.by === "you" ? "You blocked this chat" : "Your contact blocked this chat",
          body: ENDED_LINE.frozen,
        };
      return { icon: r.reason === "left" ? <LogOut size={40} /> : <Flame size={40} />, title: "This chat burned.", body: ENDED_LINE[r.reason] };
  }
}

type Props = {
  refusal: Refusal;
  onStartNew: () => void;
  /** "Use it here", for a chat open in another tab. */
  onTakeOver?: () => void;
};

/** One screen per reason this tab can't be in a chat. Focus lands on the heading. */
export function ChatRefusal({ refusal, onStartNew, onTakeOver }: Props): React.ReactElement {
  const h1 = useRef<HTMLHeadingElement>(null);
  useEffect(() => h1.current?.focus(), [refusal]);
  const c = copyFor(refusal);
  return (
    <main className="center-screen">
      <span className="ended-icon" aria-hidden="true">
        {c.icon}
      </span>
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
