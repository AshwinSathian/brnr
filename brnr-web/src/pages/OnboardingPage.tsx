import React, { useEffect, useState } from "react";
import { ArrowRight } from "lucide-react";
import { Button } from "../components/ui/Button";
import { AmbientBackground } from "../components/layout/AmbientBackground";
import { getOrCreateIdentity } from "../crypto/webE2ee";
import { deriveSafetyCode } from "../crypto/safetyCode";

type Props = {
  onContinue: () => void;
};

export function OnboardingPage({ onContinue }: Props): React.ReactElement {
  const [screen, setScreen] = useState(0);
  const totalScreens = 3;
  // First 4 emojis of self-fingerprint (both args same = self-fingerprint for onboarding)
  const [fingerprintEmojis, setFingerprintEmojis] = useState<string[]>([]);

  function goNext() {
    if (screen < totalScreens - 1) {
      setScreen((s) => s + 1);
    } else {
      onContinue();
    }
  }

  // Derive fingerprint from user's own identity key on mount
  useEffect(() => {
    const identity = getOrCreateIdentity();
    void deriveSafetyCode(
      identity.bundle.identitySignPkB64,
      identity.bundle.identitySignPkB64,
    ).then((emojis) => {
      // Show first 4 emojis for onboarding preview
      setFingerprintEmojis(emojis.slice(0, 4));
    });
  }, []);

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
          padding: "32px 20px calc(40px + env(safe-area-inset-bottom, 0px))",
          position: "relative",
        }}
      >
        {/* Slide container */}
        <div
          style={{
            width: "100%",
            maxWidth: 440,
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            flex: 1,
            justifyContent: "center",
          }}
        >
          {/* Screen 1 — Your words. Nowhere else. */}
          {screen === 0 && (
            <div
              key="screen-0"
              style={{ textAlign: "center", animation: "fadeSlideUp 350ms var(--ease-out) both" }}
            >
              {/* BRNR logo */}
              <div
                className="gradient-text"
                style={{
                  fontFamily: "var(--font-mono)",
                  fontSize: "clamp(52px, 12vw, 68px)",
                  fontWeight: 900,
                  letterSpacing: "-0.05em",
                  lineHeight: 1,
                  marginBottom: 24,
                }}
              >
                BRNR
              </div>

              {/* Large gradient headline */}
              <h1
                className="gradient-text"
                style={{
                  fontSize: "clamp(28px, 8vw, 40px)",
                  fontWeight: 900,
                  letterSpacing: "-0.03em",
                  lineHeight: 1.1,
                  marginBottom: 16,
                }}
              >
                Your words.
                <br />
                Nowhere else.
              </h1>

              <p
                style={{
                  fontSize: 16,
                  color: "var(--text-primary)",
                  fontWeight: 500,
                  lineHeight: 1.5,
                  marginBottom: 8,
                }}
              >
                No account. No logs. No servers that know what you said.
              </p>

              <p style={{ fontSize: 12, color: "var(--text-muted)", marginBottom: 32 }}>
                Open source · Zero PII ·{" "}
                <a
                  href="#"
                  style={{ color: "var(--fg)", textDecoration: "underline" }}
                  onClick={(e) => e.preventDefault()}
                >
                  View source →
                </a>
              </p>

              <p style={{ fontSize: 11, color: "var(--text-muted)", marginBottom: 32 }}>
                Open source — anyone can verify our claims{" "}
                <a
                  href="#"
                  style={{ color: "var(--fg)" }}
                  onClick={(e) => e.preventDefault()}
                >
                  → GitHub
                </a>
              </p>

              <Button
                variant="primary"
                size="lg"
                fullWidth
                onClick={goNext}
                icon={<ArrowRight size={17} />}
                iconPosition="right"
              >
                Let's go →
              </Button>
            </div>
          )}

          {/* Screen 2 — How it works */}
          {screen === 1 && (
            <div
              key="screen-1"
              style={{ width: "100%", animation: "fadeSlideUp 350ms var(--ease-out) both" }}
            >
              <h1
                style={{
                  fontSize: "clamp(24px, 7vw, 32px)",
                  fontWeight: 900,
                  color: "var(--text-primary)",
                  letterSpacing: "-0.03em",
                  textAlign: "center",
                  marginBottom: 8,
                }}
              >
                How it works
              </h1>
              <p style={{ fontSize: 14, color: "var(--text-muted)", textAlign: "center", marginBottom: 32 }}>
                Simple by design. Private by default.
              </p>

              <div style={{ display: "flex", flexDirection: "column", gap: 12, marginBottom: 40 }}>
                {[
                  {
                    emoji: "🔥",
                    title: "Ephemeral",
                    body: "Messages expire. Conversations don't last forever.",
                  },
                  {
                    emoji: "🔒",
                    title: "Encrypted",
                    body: "Only you and your peer can read messages. Not even us.",
                  },
                  {
                    emoji: "👤",
                    title: "Anonymous",
                    body: "No email, phone, or name. Ever.",
                  },
                ].map((row) => (
                  <div
                    key={row.title}
                    style={{
                      display: "flex",
                      gap: 16,
                      padding: "18px 20px",
                      background: "var(--panel)",
                      border: "1px solid var(--border)",
                      borderRadius: "var(--r-xl)",
                      alignItems: "center",
                    }}
                  >
                    <div
                      style={{
                        width: 48,
                        height: 48,
                        borderRadius: "var(--r-lg)",
                        background: "rgba(255,92,58,0.1)",
                        border: "1px solid rgba(255,92,58,0.2)",
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "center",
                        fontSize: 22,
                        flexShrink: 0,
                      }}
                    >
                      {row.emoji}
                    </div>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <p
                        style={{
                          fontSize: 15,
                          fontWeight: 700,
                          color: "var(--text-primary)",
                          marginBottom: 3,
                        }}
                      >
                        {row.title}
                      </p>
                      <p style={{ fontSize: 13, color: "var(--text-muted)", lineHeight: 1.5 }}>
                        {row.body}
                      </p>
                    </div>
                  </div>
                ))}
              </div>

              <Button
                variant="primary"
                size="lg"
                fullWidth
                onClick={goNext}
                icon={<ArrowRight size={17} />}
                iconPosition="right"
              >
                Got it →
              </Button>
            </div>
          )}

          {/* Screen 3 — Your identity */}
          {screen === 2 && (
            <div
              key="screen-2"
              style={{ width: "100%", animation: "fadeSlideUp 350ms var(--ease-out) both", textAlign: "center" }}
            >
              <h1
                style={{
                  fontSize: "clamp(22px, 6vw, 30px)",
                  fontWeight: 900,
                  color: "var(--text-primary)",
                  letterSpacing: "-0.02em",
                  marginBottom: 8,
                }}
              >
                Your identity
              </h1>
              <p style={{ fontSize: 14, color: "var(--text-muted)", marginBottom: 28 }}>
                Anonymous. Session-only. Yours.
              </p>

              {/* Fingerprint emoji display */}
              <div
                style={{
                  display: "flex",
                  justifyContent: "center",
                  gap: 12,
                  marginBottom: 20,
                  padding: "20px",
                  background: "var(--panel)",
                  border: "1px solid var(--border)",
                  borderRadius: "var(--r-xl)",
                }}
              >
                {fingerprintEmojis.map((emoji, i) => (
                  <div
                    key={i}
                    style={{
                      width: 56,
                      height: 56,
                      borderRadius: "var(--r-lg)",
                      background: "rgba(255,92,58,0.08)",
                      border: "1.5px solid rgba(255,92,58,0.2)",
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "center",
                      fontSize: 26,
                    }}
                  >
                    {emoji}
                  </div>
                ))}
              </div>

              <p
                style={{
                  fontSize: 14,
                  color: "var(--text-primary)",
                  lineHeight: 1.6,
                  marginBottom: 12,
                }}
              >
                This is your cryptographic fingerprint. When you connect with someone, match these emojis to confirm you're not being intercepted.
              </p>

              <p style={{ fontSize: 12, color: "var(--text-muted)", marginBottom: 32, lineHeight: 1.5 }}>
                Lives only in this browser session — gone when you close the tab.
              </p>

              <Button
                variant="primary"
                size="lg"
                fullWidth
                onClick={goNext}
                icon={<ArrowRight size={17} />}
                iconPosition="right"
              >
                Start chatting →
              </Button>

              {/* Footer links */}
              <div style={{ marginTop: 20, display: "flex", justifyContent: "center", gap: 16 }}>
                <a
                  href="/privacy"
                  style={{ fontSize: 12, color: "var(--text-muted)", textDecoration: "underline" }}
                >
                  Privacy Policy
                </a>
                <a
                  href="#"
                  style={{ fontSize: 12, color: "var(--text-muted)" }}
                  onClick={(e) => e.preventDefault()}
                >
                  Open source — verify our claims
                </a>
              </div>
            </div>
          )}
        </div>

        {/* Slide dots indicator */}
        <div
          style={{
            display: "flex",
            gap: 8,
            justifyContent: "center",
            marginTop: 32,
          }}
        >
          {Array.from({ length: totalScreens }).map((_, i) => (
            <button
              key={i}
              onClick={() => setScreen(i)}
              style={{
                width: i === screen ? 24 : 8,
                height: 8,
                borderRadius: "var(--r-full)",
                background: i === screen ? "var(--fg)" : "var(--border)",
                border: "none",
                cursor: "pointer",
                transition: "all 300ms var(--ease-out)",
                padding: 0,
                minHeight: 44,
                display: "flex",
                alignItems: "center",
              }}
              aria-label={`Go to screen ${i + 1}`}
            />
          ))}
        </div>

        <p style={{ fontSize: 12, color: "var(--text-muted)", marginTop: 16, textAlign: "center" }}>
          End-to-end encrypted · Zero PII stored
        </p>
      </div>
    </AmbientBackground>
  );
}
