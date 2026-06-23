import React, { useState } from "react";
import { Lock, Copy, Check } from "lucide-react";

type Props = {
  chatId: string;
};

function formatCode(id: string): string {
  return (id.toUpperCase().match(/.{1,4}/g) ?? [id.toUpperCase()]).join(" ");
}

export function EmptyState({ chatId }: Props): React.ReactElement {
  const [copied, setCopied] = useState(false);

  async function handleCopy() {
    await navigator.clipboard.writeText(chatId.toUpperCase());
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  }

  return (
    <div
      style={{
        flex: 1,
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        justifyContent: "center",
        padding: "40px 24px",
        gap: 24,
        animation: "fadeIn 400ms var(--ease-out) both",
        userSelect: "none",
      }}
    >
      {/* Icon */}
      <div
        style={{
          width: 64,
          height: 64,
          borderRadius: "50%",
          background: "rgba(255,92,58,0.08)",
          border: "1.5px solid rgba(255,92,58,0.2)",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          color: "var(--fg)",
        }}
      >
        <Lock size={24} />
      </div>

      {/* Text */}
      <div style={{ textAlign: "center", maxWidth: 280 }}>
        <p style={{ fontSize: 16, fontWeight: 700, color: "var(--text-primary)", marginBottom: 8 }}>
          End-to-end encrypted
        </p>
        <p style={{ fontSize: 13, color: "var(--text-muted)", lineHeight: 1.6 }}>
          Share your chat code with someone to start. Messages disappear when you both leave.
        </p>
      </div>

      {/* Code block */}
      <button
        onClick={handleCopy}
        title={copied ? "Copied!" : "Copy chat code"}
        style={{
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          gap: 10,
          padding: "16px 24px",
          background: "var(--panel)",
          border: `1.5px solid ${copied ? "rgba(48,209,88,0.4)" : "var(--border)"}`,
          borderRadius: "var(--r-xl)",
          cursor: "pointer",
          transition: "border-color 200ms",
          width: "100%",
          maxWidth: 300,
        }}
      >
        <span
          style={{
            fontFamily: "var(--font-mono)",
            fontSize: 22,
            fontWeight: 700,
            letterSpacing: "0.14em",
            color: "var(--fg)",
            lineHeight: 1,
          }}
        >
          {formatCode(chatId)}
        </span>

        <span
          style={{
            display: "flex",
            alignItems: "center",
            gap: 5,
            fontSize: 12,
            color: copied ? "var(--success)" : "var(--text-muted)",
            fontWeight: 500,
            transition: "color 200ms",
          }}
        >
          {copied ? <Check size={12} /> : <Copy size={12} />}
          {copied ? "Copied!" : "Tap to copy code"}
        </span>
      </button>

      <p style={{ fontSize: 11, color: "var(--text-muted)", textAlign: "center", lineHeight: 1.6 }}>
        Zero accounts · No logs · Messages are ephemeral
      </p>
    </div>
  );
}
