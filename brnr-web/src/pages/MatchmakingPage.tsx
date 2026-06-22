import React, { useCallback } from "react";
import { useNavigate } from "react-router-dom";
import { Shuffle, X, Wifi } from "lucide-react";
import type { ChatId } from "@brnr/contracts";
import { Button } from "../components/ui/Button";
import { AmbientBackground } from "../components/layout/AmbientBackground";
import { useMatchmaking } from "../hooks/useMatchmaking";

export function MatchmakingPage(): React.ReactElement {
  const navigate = useNavigate();

  const handleMatch = useCallback(
    (chatId: ChatId) => {
      navigate(`/chat/${chatId}`);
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
          minHeight: "100dvh",
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          justifyContent: "center",
          padding: "32px 20px",
          gap: 32,
        }}
      >
        {/* Animated icon */}
        <div
          style={{
            position: "relative",
            width: 100,
            height: 100,
          }}
        >
          {/* Pulse rings */}
          {phase.kind === "waiting" && (
            <>
              {[0, 1, 2].map((i) => (
                <div
                  key={i}
                  style={{
                    position: "absolute",
                    inset: 0,
                    borderRadius: "50%",
                    border: "2px solid var(--fg)",
                    opacity: 0,
                    animation: `pulse 2.4s ease-out infinite ${i * 0.8}s`,
                    transform: "scale(1)",
                  }}
                />
              ))}
            </>
          )}
          <div
            style={{
              position: "relative",
              width: "100%",
              height: "100%",
              borderRadius: "50%",
              background: phase.kind === "matched"
                ? "rgba(48,209,88,0.15)"
                : "rgba(255,92,58,0.12)",
              border: `2px solid ${phase.kind === "matched" ? "rgba(48,209,88,0.4)" : "rgba(255,92,58,0.3)"}`,
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              transition: "all 400ms",
            }}
          >
            {phase.kind === "matched" ? (
              <Wifi size={36} color="var(--success)" />
            ) : (
              <Shuffle
                size={36}
                color="var(--fg)"
                style={{
                  animation: phase.kind === "waiting" ? "spin 3s linear infinite" : "none",
                }}
              />
            )}
          </div>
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

          {phase.kind === "joining" && (
            <>
              <h1
                style={{
                  fontSize: "var(--text-xl)",
                  fontWeight: 800,
                  color: "var(--text-primary)",
                  marginBottom: 8,
                }}
              >
                Joining queue…
              </h1>
              <p style={{ fontSize: 14, color: "var(--text-muted)" }}>
                Getting you set up.
              </p>
            </>
          )}

          {phase.kind === "waiting" && (
            <>
              <h1
                style={{
                  fontSize: "var(--text-xl)",
                  fontWeight: 800,
                  color: "var(--text-primary)",
                  marginBottom: 8,
                }}
              >
                Finding someone…
              </h1>
              <p style={{ fontSize: 14, color: "var(--text-muted)" }}>
                Hang tight while we look for a match.
                {phase.estimatedWaitMs && (
                  <span style={{ color: "var(--fg)" }}>
                    {" "}Est. {Math.ceil(phase.estimatedWaitMs / 1000)}s
                  </span>
                )}
              </p>
            </>
          )}

          {phase.kind === "matched" && (
            <>
              <h1
                style={{
                  fontSize: "var(--text-xl)",
                  fontWeight: 800,
                  color: "var(--success)",
                  marginBottom: 8,
                }}
              >
                Found a match!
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
            <Button variant="primary" size="lg" fullWidth onClick={joinQueue} icon={<Shuffle size={17} />}>
              Find someone
            </Button>
          )}
          {phase.kind === "error" && (
            <Button variant="primary" size="lg" fullWidth onClick={joinQueue} icon={<Shuffle size={17} />}>
              Try again
            </Button>
          )}

          {(phase.kind === "idle" || phase.kind === "error") && (
            <Button variant="ghost" size="md" fullWidth onClick={() => navigate("/")}>
              Back
            </Button>
          )}

          {(phase.kind === "waiting" || phase.kind === "joining") && (
            <Button
              variant="secondary"
              size="md"
              fullWidth
              onClick={handleCancel}
              icon={<X size={15} />}
            >
              Cancel
            </Button>
          )}
        </div>
      </div>
    </AmbientBackground>
  );
}
