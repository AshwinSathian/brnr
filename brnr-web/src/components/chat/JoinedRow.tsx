import React from "react";
import { Shield } from "lucide-react";
import { Button } from "../ui/Button";
import { formatChatCode } from "../../lib/chatCode";
import type { ChatState } from "../../chat/state";

/** The joined moment's words, shared by the row and the status announcement (L3). */
export function joinedText(j: NonNullable<ChatState["joined"]>): string {
  if (j.by === "you") return "You joined the chat.";
  const sent = j.sent === 0 ? "" : j.sent === 1 ? " 1 message sent." : ` ${j.sent} messages sent.`;
  return `Your contact is here.${sent}`;
}

/** The log row for the joined moment (L3), replacing the toast (UX-24). The used code is struck. */
export function JoinedRow({
  joined,
  chatId,
  onCompare,
}: {
  joined: NonNullable<ChatState["joined"]>;
  chatId: string;
  onCompare: () => void;
}): React.ReactElement {
  return (
    <div className="joined-row">
      {joined.by === "contact" && (
        <p className="helper joined-code">
          <s className="mono" translate="no">{formatChatCode(chatId)}</s>
          <span>Used. No one else can join.</span>
        </p>
      )}
      <p className="body-text">{joinedText(joined)}</p>
      <Button variant="secondary" icon={<Shield size={16} />} onClick={onCompare}>
        Compare safety numbers
      </Button>
    </div>
  );
}
