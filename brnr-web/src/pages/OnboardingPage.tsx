import React, { useEffect, useRef } from "react";
import { Timer, Lock, AlertTriangle, RefreshCw, ArrowRight } from "lucide-react";
import { Button } from "../components/ui/Button";
import { AmbientBackground } from "../components/layout/AmbientBackground";

type FeatureRow = {
  icon: React.ReactNode;
  title: string;
  body: string;
};

const ROWS: FeatureRow[] = [
  {
    icon: <Timer size={20} color="var(--fg)" />,
    title: "Chats don't last",
    body: "Messages are temporary. Only share what you're comfortable losing.",
  },
  {
    icon: <Lock size={20} color="var(--fg)" />,
    title: "Anyone with the code can join",
    body: "Share your chat code only with people you trust.",
  },
  {
    icon: <AlertTriangle size={20} color="var(--fg)" />,
    title: "Wipe is permanent",
    body: "Wiping clears the entire chat for everyone. No undo.",
  },
  {
    icon: <RefreshCw size={20} color="var(--fg)" />,
    title: "Same code, same chat",
    body: "Rejoin from any device using the same code — unless the chat was wiped.",
  },
];

type Props = {
  onContinue: () => void;
};

export function OnboardingPage({ onContinue }: Props): React.ReactElement {
  const rowRefs = useRef<(HTMLDivElement | null)[]>([]);

  useEffect(() => {
    const STAGGER = 80;
    const BASE_DELAY = 300;

    rowRefs.current.forEach((el, i) => {
      if (!el) return;
      el.style.opacity = "0";
      el.style.transform = "translateY(14px)";
      setTimeout(() => {
        if (!el) return;
        el.style.transition = `opacity 450ms var(--ease-out), transform 450ms var(--ease-out)`;
        el.style.opacity = "1";
        el.style.transform = "translateY(0)";
      }, BASE_DELAY + i * STAGGER);
    });
  }, []);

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
          padding: "32px 20px 40px",
        }}
      >
        {/* Header */}
        <div
          ref={(el) => { rowRefs.current[0] = el; }}
          style={{
            textAlign: "center",
            marginBottom: 40,
          }}
        >
          <div
            style={{
              fontFamily: "var(--font-mono)",
              fontSize: "var(--text-4xl)",
              fontWeight: 900,
              letterSpacing: "-0.04em",
              lineHeight: 1,
              marginBottom: 8,
            }}
            className="gradient-text"
          >
            BRNR
          </div>
          <p
            style={{
              fontSize: "var(--text-lg)",
              fontWeight: 700,
              color: "var(--text-primary)",
              marginBottom: 4,
            }}
          >
            Before you start
          </p>
          <p style={{ fontSize: 14, color: "var(--text-muted)" }}>
            BRNR chats are different.
          </p>
        </div>

        {/* Feature rows */}
        <div
          style={{
            width: "100%",
            maxWidth: 440,
            display: "flex",
            flexDirection: "column",
            gap: 12,
            marginBottom: 40,
          }}
        >
          {ROWS.map((row, i) => (
            <div
              key={i}
              ref={(el) => { rowRefs.current[i + 1] = el; }}
              style={{
                display: "flex",
                gap: 16,
                padding: "16px 20px",
                background: "var(--panel)",
                border: "1px solid var(--border)",
                borderRadius: "var(--r-xl)",
              }}
            >
              <div
                style={{
                  width: 40,
                  height: 40,
                  borderRadius: "var(--r-lg)",
                  background: "rgba(255,92,58,0.1)",
                  border: "1px solid rgba(255,92,58,0.2)",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  flexShrink: 0,
                }}
              >
                {row.icon}
              </div>
              <div style={{ flex: 1, minWidth: 0 }}>
                <p
                  style={{
                    fontSize: 14,
                    fontWeight: 700,
                    color: "var(--text-primary)",
                    marginBottom: 3,
                    lineHeight: 1.3,
                  }}
                >
                  {row.title}
                </p>
                <p
                  style={{
                    fontSize: 13,
                    color: "var(--text-muted)",
                    lineHeight: 1.5,
                  }}
                >
                  {row.body}
                </p>
              </div>
            </div>
          ))}
        </div>

        {/* CTA */}
        <div
          ref={(el) => { rowRefs.current[ROWS.length + 1] = el; }}
          style={{
            width: "100%",
            maxWidth: 440,
          }}
        >
          <Button
            variant="primary"
            size="lg"
            fullWidth
            onClick={onContinue}
            icon={<ArrowRight size={17} />}
            iconPosition="right"
          >
            I understand, let's chat
          </Button>
          <p
            style={{
              fontSize: 12,
              color: "var(--text-muted)",
              textAlign: "center",
              marginTop: 12,
            }}
          >
            End-to-end encrypted · Zero PII stored
          </p>
        </div>
      </div>
    </AmbientBackground>
  );
}
