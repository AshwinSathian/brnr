import React from "react";
import { AmbientBackground } from "../components/layout/AmbientBackground";

export function PrivacyPage(): React.ReactElement {
  return (
    <AmbientBackground intensity="medium">
      <div
        className="page-enter"
        style={{
          minHeight: "100dvh",
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          padding: "48px 24px 64px",
        }}
      >
        <div style={{ width: "100%", maxWidth: 640 }}>
          {/* Header */}
          <div style={{ marginBottom: 48, textAlign: "center" }}>
            <a
              href="/"
              style={{
                fontFamily: "var(--font-mono)",
                fontSize: 28,
                fontWeight: 900,
                letterSpacing: "-0.05em",
                display: "inline-block",
                marginBottom: 16,
              }}
              className="gradient-text"
            >
              BRNR
            </a>
            <h1
              style={{
                fontSize: "clamp(24px, 6vw, 36px)",
                fontWeight: 900,
                color: "var(--text-primary)",
                letterSpacing: "-0.02em",
                marginBottom: 8,
              }}
            >
              Privacy Policy
            </h1>
            <p style={{ fontSize: 14, color: "var(--text-muted)" }}>
              Last updated: June 2026
            </p>
          </div>

          {/* Sections */}
          <div style={{ display: "flex", flexDirection: "column", gap: 32 }}>

            <Section title="What we collect: Nothing about you.">
              <ul style={{ paddingLeft: 0, listStyle: "none", display: "flex", flexDirection: "column", gap: 10 }}>
                <BulletItem>No email, phone number, or name — ever.</BulletItem>
                <BulletItem>A random anonymous token is generated fresh in your browser each session. It is discarded when you close the tab.</BulletItem>
              </ul>
            </Section>

            <Section title="What we store: Temporary ciphertext.">
              <ul style={{ paddingLeft: 0, listStyle: "none", display: "flex", flexDirection: "column", gap: 10 }}>
                <BulletItem>Your encrypted messages (we cannot read them — you hold the only keys).</BulletItem>
                <BulletItem>Auto-deleted after 24 hours maximum, sooner when you leave.</BulletItem>
              </ul>
            </Section>

            <Section title="What we share: Nothing. There's nothing to share.">
              <p style={{ fontSize: 15, color: "var(--text-muted)", lineHeight: 1.7 }}>
                We do not share, sell, or trade any data. There is no data about you to share.
              </p>
            </Section>

            <Section title="Where data lives">
              <ul style={{ paddingLeft: 0, listStyle: "none", display: "flex", flexDirection: "column", gap: 10 }}>
                <BulletItem>A private server. Not in any cloud provider.</BulletItem>
                <BulletItem>We have no third-party analytics, no ad networks, no tracking pixels.</BulletItem>
              </ul>
            </Section>

            <Section title="Legal contact">
              <p style={{ fontSize: 15, color: "var(--text-muted)", lineHeight: 1.7 }}>
                For legal inquiries only:{" "}
                <a href="mailto:ashwinsathyan19@gmail.com" style={{ color: "var(--fg)" }}>
                  ashwinsathyan19@gmail.com
                </a>{" "}
                — not for support.
              </p>
            </Section>

            {/* T3 — Open source */}
            <Section title="Open source">
              <p style={{ fontSize: 15, color: "var(--text-muted)", lineHeight: 1.7, marginBottom: 12 }}>
                BRNR's full source code is publicly available. Anyone can read it, audit it, and verify our claims.
              </p>
              <a
                href="#"
                onClick={(e) => e.preventDefault()}
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  gap: 6,
                  color: "var(--fg)",
                  fontWeight: 600,
                  fontSize: 14,
                  border: "1.5px solid rgba(255,92,58,0.3)",
                  borderRadius: "var(--r-md)",
                  padding: "10px 18px",
                  background: "rgba(255,92,58,0.06)",
                  textDecoration: "none",
                  minHeight: 44,
                }}
              >
                View on GitHub →
              </a>
            </Section>

            {/* T2 — Warrant Canary */}
            <div
              style={{
                padding: "20px 24px",
                background: "var(--panel)",
                border: "1px solid var(--border)",
                borderRadius: "var(--r-xl)",
                borderLeft: "3px solid var(--fg)",
              }}
            >
              <p
                style={{
                  fontSize: 13,
                  fontWeight: 700,
                  textTransform: "uppercase",
                  letterSpacing: "0.07em",
                  color: "var(--fg)",
                  marginBottom: 10,
                }}
              >
                Warrant Canary
              </p>
              <p style={{ fontSize: 14, color: "var(--text-muted)", lineHeight: 1.7 }}>
                As of <strong style={{ color: "var(--text-primary)" }}>June 2026</strong>, BRNR has never received a legal demand for user data. We cannot receive meaningful demands because we hold none. This statement is updated monthly.
              </p>
            </div>

          </div>

          {/* Footer */}
          <div style={{ marginTop: 48, textAlign: "center" }}>
            <a
              href="/"
              style={{
                fontSize: 14,
                color: "var(--fg)",
                fontWeight: 600,
                textDecoration: "underline",
                textUnderlineOffset: 2,
              }}
            >
              ← Back to BRNR
            </a>
          </div>
        </div>
      </div>
    </AmbientBackground>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }): React.ReactElement {
  return (
    <div>
      <h2
        style={{
          fontSize: 17,
          fontWeight: 700,
          color: "var(--text-primary)",
          marginBottom: 12,
          letterSpacing: "-0.01em",
        }}
      >
        {title}
      </h2>
      {children}
    </div>
  );
}

function BulletItem({ children }: { children: React.ReactNode }): React.ReactElement {
  return (
    <li
      style={{
        display: "flex",
        gap: 10,
        alignItems: "flex-start",
        fontSize: 15,
        color: "var(--text-muted)",
        lineHeight: 1.6,
      }}
    >
      <span style={{ color: "var(--fg)", flexShrink: 0, marginTop: 2 }}>—</span>
      {children}
    </li>
  );
}
