import { CHAT_ID_REGEX } from "@brnr/contracts";
import React, { useState } from "react";

type Props = {
  onJoin: (chatId: string) => void;
};

const BRAND = "BRNR";
const CODE_LEN = 12;

function generateId(): string {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789";
  return Array.from(crypto.getRandomValues(new Uint8Array(CODE_LEN)))
    .map((b) => chars[b % chars.length])
    .join("");
}

const s: Record<string, React.CSSProperties> = {
  page: {
    flex: 1,
    display: "flex",
    flexDirection: "column",
    alignItems: "center",
    justifyContent: "center",
    gap: 32,
    padding: 24,
    background: "#09090b",
    minHeight: "100dvh",
  },
  brand: {
    fontSize: 48,
    fontWeight: 900,
    letterSpacing: -2,
    background: "linear-gradient(135deg,#7C3AED,#A78BFA)",
    WebkitBackgroundClip: "text",
    WebkitTextFillColor: "transparent",
    userSelect: "none",
  },
  tagline: {
    color: "#a1a1aa",
    fontSize: 15,
    textAlign: "center",
    maxWidth: 300,
    lineHeight: 1.5,
  },
  card: {
    background: "#18181b",
    border: "1px solid #27272a",
    borderRadius: 16,
    padding: "24px 28px",
    display: "flex",
    flexDirection: "column",
    gap: 16,
    width: "100%",
    maxWidth: 360,
  },
  label: { color: "#a1a1aa", fontSize: 13, fontWeight: 500, letterSpacing: 0.3 },
  input: {
    background: "#09090b",
    border: "1px solid #3f3f46",
    borderRadius: 10,
    padding: "10px 14px",
    color: "#fafafa",
    fontSize: 16,
    letterSpacing: 2,
    fontFamily: "monospace",
    width: "100%",
    outline: "none",
  },
  btnPrimary: {
    background: "linear-gradient(135deg,#7C3AED,#5B21B6)",
    color: "#fff",
    border: "none",
    borderRadius: 10,
    padding: "12px 0",
    fontSize: 15,
    fontWeight: 600,
    cursor: "pointer",
    width: "100%",
    letterSpacing: 0.3,
  },
  btnSecondary: {
    background: "transparent",
    color: "#a1a1aa",
    border: "1px solid #3f3f46",
    borderRadius: 10,
    padding: "11px 0",
    fontSize: 15,
    fontWeight: 500,
    cursor: "pointer",
    width: "100%",
  },
  hint: { color: "#52525b", fontSize: 12, textAlign: "center" as const },
  error: { color: "#f87171", fontSize: 13 },
};

export function StartPage({ onJoin }: Props): React.ReactElement {
  const [code, setCode] = useState("");
  const [error, setError] = useState("");

  const trimmed = code.trim().toUpperCase().slice(0, CODE_LEN);
  const valid = CHAT_ID_REGEX.test(trimmed);

  function handleNew() {
    onJoin(generateId());
  }

  function handleJoin() {
    if (!valid) {
      setError("Must be a 12-character alphanumeric code.");
      return;
    }
    onJoin(trimmed);
  }

  function handleKeyDown(e: React.KeyboardEvent) {
    if (e.key === "Enter" && valid) handleJoin();
  }

  // Deep-link: ?c=<chatId>
  React.useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const c = params.get("c");
    if (c && CHAT_ID_REGEX.test(c.toUpperCase())) {
      onJoin(c.toUpperCase());
    }
  }, [onJoin]);

  return (
    <div style={s.page}>
      <div>
        <div style={s.brand}>{BRAND}</div>
        <p style={s.tagline}>No accounts. No history. End-to-end encrypted.</p>
      </div>

      <div style={s.card}>
        <div>
          <div style={s.label}>Start a new chat</div>
          <div style={{ height: 10 }} />
          <button style={s.btnPrimary} onClick={handleNew}>
            Start chat
          </button>
        </div>

        <div style={{ borderTop: "1px solid #27272a", paddingTop: 16 }}>
          <div style={s.label}>Or join with a code</div>
          <div style={{ height: 8 }} />
          <input
            style={s.input}
            placeholder="12-character code"
            value={code}
            maxLength={CODE_LEN}
            onChange={(e) => {
              setCode(e.target.value.toUpperCase());
              setError("");
            }}
            onKeyDown={handleKeyDown}
            autoComplete="off"
            autoCorrect="off"
            autoCapitalize="characters"
            spellCheck={false}
          />
          {error && <div style={{ ...s.error, marginTop: 6 }}>{error}</div>}
          <div style={{ height: 10 }} />
          <button
            style={{ ...s.btnSecondary, opacity: valid ? 1 : 0.4 }}
            onClick={handleJoin}
            disabled={!valid}
          >
            Join chat
          </button>
        </div>
      </div>

      <p style={s.hint}>Messages are temporary. Share the code, start talking.</p>
    </div>
  );
}
