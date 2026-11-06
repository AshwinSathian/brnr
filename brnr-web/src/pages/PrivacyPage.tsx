import React from "react";
import { ArrowLeft } from "lucide-react";

export function PrivacyPage(): React.ReactElement {
  return (
    <main className="doc-page">
      <title>Privacy · BRNR</title>
      <div className="doc">
        <header className="doc-head">
          <a href="/" className="wordmark doc-wordmark">BRNR</a>
          <h1 className="ended-title">Privacy policy</h1>
          <p className="helper">Last updated: October 2026</p>
        </header>

          {/* Sections */}
          <div className="doc-sections">

            <Section title="What we collect: as little as we can.">
              <ul className="doc-list">
                <BulletItem>No email, phone number or name. Ever.</BulletItem>
                <BulletItem>Your browser makes a random, anonymous token for each tab session. Closing the tab throws it away.</BulletItem>
                <BulletItem>The server does see metadata: when you connect, which chat code you use, a device name taken from your browser, and the nickname you pick. Nicknames are not encrypted.</BulletItem>
              </ul>
            </Section>

            <Section title="What we store: Temporary ciphertext.">
              <ul className="doc-list">
                <BulletItem>Your messages, encrypted. We can't read them; only you and your contact hold the keys.</BulletItem>
                <BulletItem>Deleted automatically after 24 hours at most. Sooner on a shorter chat timer, or when you both leave a chat set to end with the session.</BulletItem>
              </ul>
            </Section>

            <Section title="What we share: nothing.">
              <p>
                We don't share, sell or trade any data.
              </p>
            </Section>

            <Section title="Where data lives">
              <ul className="doc-list">
                <BulletItem>On one private machine, not a cloud server. Traffic reaches it through Cloudflare, which handles the connection but can't read your encrypted messages.</BulletItem>
                <BulletItem>No third-party analytics, ad networks or tracking pixels.</BulletItem>
              </ul>
            </Section>

            <Section title="Legal contact">
              <p>
                Legal requests only, not support:{" "}
                <a href="mailto:ashwinsathyan19@gmail.com">
                  ashwinsathyan19@gmail.com
                </a>
              </p>
            </Section>

            {/* T3 — Security contact */}
            <Section title="Security">
              <p>
                BRNR's encryption has not been independently audited. To report a vulnerability, email{" "}
                <a href="mailto:ashwinsathyan19@gmail.com">
                  ashwinsathyan19@gmail.com
                </a>{" "}
                with the subject <code>[BRNR Security]</code>. Please don't post details publicly.
              </p>
            </Section>

            {/* T2 — Warrant Canary */}
            <div className="card doc-canary">
              <h2 className="section-label">Warrant canary</h2>
              <p>
                As of <strong>October 2026</strong>, BRNR has never received a legal demand for user data. There is little to hand over: encrypted messages for up to 24 hours, and the metadata listed above.
              </p>
            </div>
          </div>

        <p className="doc-foot">
          <a href="/" className="settings-link">
            <ArrowLeft size={16} className="icon-dir" aria-hidden="true" />
            Back to BRNR
          </a>
        </p>
      </div>
    </main>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }): React.ReactElement {
  return (
    <section>
      <h2 className="doc-h2">{title}</h2>
      {children}
    </section>
  );
}

function BulletItem({ children }: { children: React.ReactNode }): React.ReactElement {
  return <li>{children}</li>;
}
