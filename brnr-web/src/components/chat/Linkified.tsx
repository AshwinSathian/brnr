import React, { useMemo } from "react";
import { linkTokens } from "./logModel";

/** Message text with its http(s) links tappable. No previews: they would tell a third party. */
export function Linkified({ text }: { text: string }): React.ReactElement {
  const tokens = useMemo(() => linkTokens(text), [text]);
  return (
    <>
      {tokens.map((t, i) =>
        t.href ? (
          // A tap on the link opens it; it doesn't also select the message.
          <a key={i} href={t.href} target="_blank" rel="noopener noreferrer" className="msg-link" onClick={(e) => e.stopPropagation()}>
            {t.text}
          </a>
        ) : (
          <React.Fragment key={i}>{t.text}</React.Fragment>
        ),
      )}
    </>
  );
}
