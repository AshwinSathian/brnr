import React from "react";
import { Lock } from "lucide-react";

type Props = {
  chatId: string;
};

export function EmptyState({ chatId }: Props): React.ReactElement {
  return (
    <div
      style={{
        flex: 1,
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        justifyContent: "center",
        padding: "32px 24px",
        gap: 16,
        animation: "fadeIn 400ms var(--ease-out) both",
      }}
    >
      <div
        style={{
          width: 56,
          height: 56,
          borderRadius: "50%",
          background: "var(--panel)",
          border: "1px solid var(--border)",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          color: "var(--fg)",
        }}
      >
        <Lock size={22} />
      </div>
      <div style={{ textAlign: "center", maxWidth: 260 }}>
        <p
          style={{
            fontSize: 15,
            fontWeight: 600,
            color: "var(--text-primary)",
            marginBottom: 6,
          }}
        >
          Encrypted session
        </p>
        <p style={{ fontSize: 13, color: "var(--text-muted)", lineHeight: 1.5 }}>
          Share the code{" "}
          <strong
            style={{
              fontFamily: "var(--font-mono)",
              color: "var(--fg)",
              letterSpacing: "0.08em",
            }}
          >
            {chatId.toUpperCase()}
          </strong>{" "}
          to invite someone. Messages expire in 24 hours.
        </p>
      </div>
    </div>
  );
}
