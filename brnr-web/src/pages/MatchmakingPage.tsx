import React, { useCallback, useState } from "react";
import { useNavigate } from "react-router-dom";
import { X } from "lucide-react";
import type { ChatId } from "@brnr/contracts";
import { AmbientBackground } from "../components/layout/AmbientBackground";
import { useMatchmaking } from "../hooks/useMatchmaking";

export function MatchmakingPage(): React.ReactElement {
  const navigate = useNavigate();
  const [matchFlash, setMatchFlash] = useState(false);

  const handleMatch = useCallback(
    (chatId: ChatId) => {
      setMatchFlash(true);
      setTimeout(() => {
        navigate(`/chat/${chatId}`, { state: { role: "random" } });
      }, 500);
    },
    [navigate],
  );

  const { phase, joinQueue, leaveQueue } = useMatchmaking(handleMatch);

  function handleCancel() {
    leaveQueue();
    navigate("/");
  }

  return (
    <AmbientBackground intensity="strong">
      <div
        className="page-enter"
        style={{
          minHeight: "calc(100dvh - env(safe-area-inset-top, 0px))",
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          justifyContent: "center",
          padding: "32px 20px calc(32px + env(safe-area-inset-bottom, 0px))",
          gap: 32,
        }}
      >
        {/* Match found flash */}
        {matchFlash && (
          <div
            style={{
              position: "fixed",
              inset: 0,
              background: "rgba(255,92,58,0.08)",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              zIndex: 1000,
              animation: "fadeIn 200ms var(--ease-out) both",
            }}
          >
            <div style={{ textAlign: "center" }}>
              <div style={{ fontSize: 64, marginBottom: 12 }}>🔥</div>
              <p style={{ fontSize: 22, fontWeight: 800, color: "var(--fg)" }}>
                Someone found you 🔥
              </p>
            </div>
          </div>
        )}

        {/* Large animated flame hero */}
        <div
          style={{
            width: 120,
            height: 120,
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            fontSize: 72,
            animation:
              phase.kind === "waiting" || phase.kind === "joining"
                ? "flamePulse 1.4s ease-in-out infinite"
                : "none",
            filter:
              phase.kind === "matched"
                ? "drop-shadow(0 0 24px rgba(255,92,58,0.8))"
                : "drop-shadow(0 0 12px rgba(255,92,58,0.4))",
          }}
        >
          {phase.kind === "matched" ? "🔥" : "🔥"}
        </div>

        {/* Status text */}
        <div style={{ textAlign: "center", maxWidth: 300 }}>
          {phase.kind === "idle" && (
            <>
              <h1
                style={{
                  fontSize: "var(--text-xl)",
                  fontWeight: 800,
                  color: "var(--text-primary)",
                  marginBottom: 8,
                }}
              >
                Random Chat
              </h1>
              <p style={{ fontSize: 14, color: "var(--text-muted)", lineHeight: 1.5 }}>
                Get matched with a random stranger. Encrypted, anonymous, ephemeral.
              </p>
            </>
          )}

          {(phase.kind === "joining" || phase.kind === "waiting") && (
            <>
              <h1
                style={{
                  fontSize: "var(--text-xl)",
                  fontWeight: 800,
                  color: "var(--text-primary)",
                  marginBottom: 8,
                }}
              >
                Finding someone to talk to…
              </h1>
              <p style={{ fontSize: 14, color: "var(--text-muted)", lineHeight: 1.5 }}>
                {phase.kind === "joining" ? "Getting you set up." : "Hang tight — searching for a match."}
              </p>
            </>
          )}

          {phase.kind === "matched" && (
            <>
              <h1
                style={{
                  fontSize: "var(--text-xl)",
                  fontWeight: 800,
                  color: "var(--fg)",
                  marginBottom: 8,
                }}
              >
                Someone found you 🔥
              </h1>
              <p style={{ fontSize: 14, color: "var(--text-muted)" }}>
                Starting your encrypted chat…
              </p>
            </>
          )}

          {phase.kind === "error" && (
            <>
              <h1
                style={{
                  fontSize: "var(--text-xl)",
                  fontWeight: 800,
                  color: "var(--danger)",
                  marginBottom: 8,
                }}
              >
                Couldn't match
              </h1>
              <p style={{ fontSize: 14, color: "var(--text-muted)" }}>
                {phase.message ?? "No one available right now."}
              </p>
            </>
          )}
        </div>

        {/* Actions */}
        <div style={{ display: "flex", flexDirection: "column", gap: 10, width: "100%", maxWidth: 280 }}>
          {phase.kind === "idle" && (
            <button
              onClick={joinQueue}
              style={{
                width: "100%",
                padding: "18px",
                minHeight: 56,
                background: "var(--fg)",
                border: "none",
                borderRadius: "var(--r-lg)",
                color: "#fff",
                fontSize: 17,
                fontWeight: 700,
                cursor: "pointer",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                gap: 10,
                fontFamily: "var(--font-sans)",
              }}
            >
              <span style={{ fontSize: 20 }}>🔥</span>
              Find someone
            </button>
          )}

          {phase.kind === "error" && (
            <button
              onClick={joinQueue}
              style={{
                width: "100%",
                padding: "18px",
                minHeight: 56,
                background: "var(--fg)",
                border: "none",
                borderRadius: "var(--r-lg)",
                color: "#fff",
                fontSize: 17,
                fontWeight: 700,
                cursor: "pointer",
                fontFamily: "var(--font-sans)",
              }}
            >
              Try again 🔥
            </button>
          )}

          {(phase.kind === "idle" || phase.kind === "error") && (
            <button
              onClick={() => navigate("/")}
              style={{
                width: "100%",
                padding: "14px",
                minHeight: 44,
                background: "none",
                border: "1px solid var(--border)",
                borderRadius: "var(--r-lg)",
                color: "var(--text-muted)",
                fontSize: 15,
                fontWeight: 500,
                cursor: "pointer",
                fontFamily: "var(--font-sans)",
              }}
            >
              Back
            </button>
          )}

          {(phase.kind === "waiting" || phase.kind === "joining") && (
            <button
              onClick={handleCancel}
              style={{
                width: "100%",
                padding: "14px",
                minHeight: 56,
                background: "var(--panel)",
                border: "1.5px solid var(--border)",
                borderRadius: "var(--r-lg)",
                color: "var(--text-primary)",
                fontSize: 15,
                fontWeight: 600,
                cursor: "pointer",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                gap: 8,
                fontFamily: "var(--font-sans)",
              }}
            >
              <X size={16} />
              Cancel
            </button>
          )}
        </div>
      </div>

      {/* Flame pulse animation */}
      <style>{`
        @keyframes flamePulse {
          0%, 100% { transform: scale(1); opacity: 1; }
          50% { transform: scale(1.15); opacity: 0.85; }
        }
      `}</style>
    </AmbientBackground>
  );
}
