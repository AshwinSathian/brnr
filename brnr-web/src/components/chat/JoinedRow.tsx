import React from "react";
import { LogOut, Shield, ShieldCheck } from "lucide-react";
import { Button } from "../ui/Button";
import { formatChatCode } from "../../lib/chatCode";
import type { ChatState } from "../../chat/state";

/** The joined moment's words, shared by the row and the status announcement (L3). */
export function joinedText(j: NonNullable<ChatState["joined"]>): string {
  if (j.by === "you") return "You joined the chat.";
  const sent = j.sent === 0 ? "" : j.sent === 1 ? " 1 message sent." : ` ${j.sent} messages sent.`;
  return `They're here.${sent}`;
}

/**
 * The log row for the joined moment (L3), replacing the toast (UX-24). The used code is struck.
 * Compare safety numbers shows only when the header's shield does: while connecting, or when
 * the chat can't connect, there is nothing to compare.
 */
export function JoinedRow({
  joined,
  chatId,
  canCompare,
  onCompare,
}: {
  joined: NonNullable<ChatState["joined"]>;
  chatId: string;
  canCompare: boolean;
  onCompare: () => void;
}): React.ReactElement {
  return (
    <li className="joined-row">
      {joined.by === "contact" && (
        <p className="helper joined-code">
          <s className="mono" translate="no">{formatChatCode(chatId)}</s>
          <span>Link used. No one else can join.</span>
        </p>
      )}
      <p className="body-text">{joinedText(joined)}</p>
      {canCompare && (
        <Button variant="secondary" icon={<Shield size={16} />} onClick={onCompare}>
          Compare safety numbers
        </Button>
      )}
    </li>
  );
}

const HM = new Intl.DateTimeFormat([], { hour: "numeric", minute: "2-digit" });

/** Something that happened in the chat, as a quiet line in the log with its time. */
export function LogEventRow({ event }: { event: ChatState["events"][number] }): React.ReactElement {
  const [icon, words] =
    event.kind === "left" ? [<LogOut key="i" size={14} />, "They left the chat"] : [<ShieldCheck key="i" size={14} />, "You verified their safety number"];
  return (
    <li className="log-event meta" data-kind={event.kind}>
      <span aria-hidden="true">{icon}</span>
      <span>{words}</span>
      <time className="num" dateTime={new Date(event.at).toISOString()}>
        {HM.format(event.at)}
      </time>
    </li>
  );
}
