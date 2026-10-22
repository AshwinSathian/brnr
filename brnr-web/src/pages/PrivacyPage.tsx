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
              Privacy policy
            </h1>
            <p style={{ fontSize: 14, color: "var(--text-muted)" }}>
              Last updated: October 2026
            </p>
          </div>

          {/* Sections */}
          <div style={{ display: "flex", flexDirection: "column", gap: 32 }}>

            <Section title="What we collect: as little as we can.">
              <ul style={{ paddingLeft: 0, listStyle: "none", display: "flex", flexDirection: "column", gap: 10 }}>
                <BulletItem>No email, phone number or name. Ever.</BulletItem>
                <BulletItem>Your browser makes a random, anonymous token for each tab session. Closing the tab throws it away.</BulletItem>
                <BulletItem>The server does see metadata: when you connect, which chat code you use, a device name taken from your browser, and the nickname you pick. Nicknames are not encrypted.</BulletItem>
              </ul>
            </Section>

            <Section title="What we store: Temporary ciphertext.">
              <ul style={{ paddingLeft: 0, listStyle: "none", display: "flex", flexDirection: "column", gap: 10 }}>
                <BulletItem>Your messages, encrypted. We can't read them; only you and your contact hold the keys.</BulletItem>
                <BulletItem>Deleted automatically after 24 hours at most. Sooner on a shorter chat timer, or when you both leave a chat set to end with the session.</BulletItem>
              </ul>
            </Section>

            <Section title="What we share: nothing.">
              <p style={{ fontSize: 15, color: "var(--text-muted)", lineHeight: 1.7 }}>
                We don't share, sell or trade any data.
              </p>
            </Section>

            <Section title="Where data lives">
              <ul style={{ paddingLeft: 0, listStyle: "none", display: "flex", flexDirection: "column", gap: 10 }}>
                <BulletItem>On one private machine, not a cloud server. Traffic reaches it through Cloudflare, which handles the connection but can't read your encrypted messages.</BulletItem>
                <BulletItem>No third-party analytics, ad networks or tracking pixels.</BulletItem>
              </ul>
            </Section>

            <Section title="Legal contact">
              <p style={{ fontSize: 15, color: "var(--text-muted)", lineHeight: 1.7 }}>
                Legal requests only, not support:{" "}
                <a href="mailto:ashwinsathyan19@gmail.com" style={{ color: "var(--fg)" }}>
                  ashwinsathyan19@gmail.com
                </a>
              </p>
            </Section>

            {/* T3 — Security contact */}
            <Section title="Security">
              <p style={{ fontSize: 15, color: "var(--text-muted)", lineHeight: 1.7 }}>
                BRNR's encryption has not been independently audited. To report a vulnerability, email{" "}
                <a href="mailto:ashwinsathyan19@gmail.com" style={{ color: "var(--fg)" }}>
                  ashwinsathyan19@gmail.com
                </a>{" "}
                with the subject <code>[BRNR Security]</code>. Please don't post details publicly.
              </p>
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
                Warrant canary
              </p>
              <p style={{ fontSize: 14, color: "var(--text-muted)", lineHeight: 1.7 }}>
                As of <strong style={{ color: "var(--text-primary)" }}>October 2026</strong>, BRNR has never received a legal demand for user data. There is little to hand over: encrypted messages for up to 24 hours, and the metadata listed above.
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
