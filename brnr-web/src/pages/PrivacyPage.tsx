import React from "react";
import { ArrowLeft } from "lucide-react";

export function PrivacyPage(): React.ReactElement {
  return (
    <main className="doc-page">
      <title>Privacy · BRNR</title>
      <link rel="canonical" href="https://brnr.ashwinsathian.com/privacy" />
      <div className="doc">
        <header className="doc-head">
          <a href="/" className="settings-link doc-back">
            <ArrowLeft size={16} className="icon-dir" aria-hidden="true" />
            Back to BRNR
          </a>
          <p className="wordmark doc-wordmark" translate="no" aria-hidden="true">BRNR</p>
          <h1 className="ended-title">Privacy policy</h1>
          <p className="helper">Last updated: November 2026</p>
        </header>

          {/* Sections */}
          <div className="doc-sections">

            <Section title="What we collect">
              <ul className="doc-list">
                <BulletItem>No email or phone number. A nickname only if you set one, and nicknames are not encrypted.</BulletItem>
                <BulletItem>Each tab gets a random sign-in token the first time it starts or joins a chat. It stays in that tab only.</BulletItem>
                <BulletItem>Each chat gets its own keys in this browser. They're deleted when the chat ends, or the next time you open BRNR after that.</BulletItem>
                <BulletItem>The server sees metadata: when you connect, which chat you're in, when messages are sent and roughly how long they are. It uses your IP address for rate limits and keeps it for up to a day.</BulletItem>
              </ul>
            </Section>

            <Section title="What we store">
              <ul className="doc-list">
                <BulletItem>Your messages, encrypted. We can't read them; only you and the person you chat with hold the keys.</BulletItem>
                <BulletItem>Encrypted messages stay on our server until they burn: at most 24 hours, sooner on a shorter timer, or when you've both left a chat set to end that way.</BulletItem>
                <BulletItem>Server logs keep chat activity for 2 days, without chat codes.</BulletItem>
                <BulletItem>After a chat ends, a small record (when it started, its timer, how it ended and by whom) stays until 24 hours after it was due to end: at most 2 days after it started.</BulletItem>
                <BulletItem>If either of you reports messages, we keep those messages, which we can read, and the chat's code for 30 days.</BulletItem>
              </ul>
            </Section>

            <Section title="What we share">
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
                As of <strong>December 2026</strong>, BRNR has never received a legal demand for user data. There is little to hand over: encrypted messages for up to 24 hours, any reported messages for 30 days, and the metadata listed above.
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
