import React, { useEffect, useId, useRef, useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { CHAT_TTL_OPTIONS, type ChatTtlOption } from "@brnr/contracts";
import { Plus, Settings } from "lucide-react";
import { Button } from "../components/ui/Button";
import { RadioGroup } from "../components/ui/RadioGroup";
import { SettingsDrawer } from "../components/settings/SettingsDrawer";
import { usePreferences } from "../hooks/usePreferences";
import { createChat } from "../api/chats";
import { apiErrorKind } from "../api/client";
import { getSeat, listSeats, type SeatRecord } from "../crypto/e2ee";
import { openSeats } from "../lib/returnList";
import { exitedAt, forgetStaleExit } from "../lib/quickExit";
import { chatLink, parseInvite } from "../lib/chatCode";
import { openChat } from "../lib/openChat";
import { burnLine, endsAtLabel, TTL_LABEL } from "../lib/ttlCopy";
import { Fuse } from "../components/chat/Fuse";
import { createProof } from "../lib/turnstile";

const BUSY = "Too many tries from this network. Wait a minute, then try again.";

/** The API's 503 BUSY: the day's new chats are used up until the next UTC midnight (Auth decision). */
function dailyCapLine(now = new Date()): string {
  const reset = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1));
  const at = reset.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  return `BRNR has started all the new chats it can today. Open chats still work. New ones open again at ${at}.`;
}

/**
 * One action (O5, UX-1): Start a chat, with its timer as a fuse of four choices under it (the
 * longer the timer, the longer the lit fuse) and one field for a pasted invite link. Nothing here calls the API until a button is pressed (WQ-4).
 */
export function StartPage(): React.ReactElement {
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const { prefs, setTheme, setShowReadReceipts } = usePreferences();
  const ttlId = useId();

  const [code, setCode] = useState("");
  const [codeError, setCodeError] = useState("");
  const [ttl, setTtl] = useState<ChatTtlOption>("24h");
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [checking, setChecking] = useState(false);
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState("");
  /** Where Turnstile runs its check; on screen only while it asks for a tick (lib/turnstile.ts). */
  const challengeRef = useRef<HTMLDivElement>(null);
  const [asking, setAsking] = useState(false);
  // Chats this browser is still in (D17), from local seats only: no call at launch.
  const [open, setOpen] = useState<SeatRecord[]>([]);
  useEffect(() => {
    let live = true;
    // A quick exit hides every chat opened before it, in every tab (O6): you need the code.
    const since = exitedAt();
    forgetStaleExit();
    void listSeats().then(
      (s) => live && setOpen(openSeats(s, Date.now(), since)),
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, []);

  /**
   * This browser's own seat: straight in. Otherwise only a whole invite link joins (links only):
   * a code without the invite can't found an encrypted chat, so it is refused before any claim,
   * and the invite page checks the rest.
   */
  async function handleJoin(e: React.FormEvent) {
    e.preventDefault();
    const link = parseInvite(code.trim());
    if (!link) {
      setCodeError("That isn't a BRNR link. Paste the whole link you were sent.");
      return;
    }
    setChecking(true);
    setCodeError("");
    try {
      if (await getSeat(link.code)) return openChat(navigate, link.code);
      if (!link.invite) {
        // No "#": they typed or pasted the code alone, likely read out from the other screen.
        setCodeError(
          code.includes("#")
            ? "That link is missing its key. Paste the whole link you were sent."
            : "A code on its own can't join. Ask them to send the whole link.",
        );
        return;
      }
      const url = new URL(chatLink(link.code, link.ttl, link.invite));
      void navigate(url.pathname + url.hash);
    } catch {
      setCodeError("Couldn't open that link here. This browser may not allow storage. Try again.");
    } finally {
      setChecking(false);
    }
  }

  async function handleNew() {
    setCreating(true);
    setCreateError("");
    try {
      openChat(navigate, await createChat(ttl, await createProof(challengeRef.current!, setAsking)));
    } catch (err) {
      const { busy, code, message } = (err ?? {}) as { busy?: boolean; code?: string; message?: string };
      const challenge = message === "TURNSTILE" || code === "CHALLENGE";
      setCreateError(
        challenge
          ? "Couldn't confirm a person is starting this chat. Reload the page, then try again."
          : busy === true
            ? dailyCapLine()
            : apiErrorKind(err) === "busy"
              ? BUSY
              : "Couldn't start a chat. Check your connection, then try again.",
      );
      setCreating(false);
    }
  }

  return (
    <>
      <title>BRNR: burner chats for two</title>
      {pathname === "/start" && <meta name="robots" content="noindex" />}
      <main className="start">
        <button
          type="button"
          className="icon-btn icon-btn-round start-settings"
          onClick={() => setSettingsOpen(true)}
          aria-label="Settings"
        >
          <Settings size={18} aria-hidden="true" />
        </button>

        <header className="start-hero">
          <h1 className="wordmark" translate="no">BRNR</h1>
          <p className="start-tagline">Burner chats for two</p>
          <p className="body-text">
            Send one link and they join from their browser, without an app or an account.
          </p>
        </header>

        <div className="start-stack">
          <Button block icon={<Plus size={18} />} loading={creating} onClick={() => void handleNew()}>
            Start a chat
          </Button>
          <div className="start-challenge" data-asking={asking || undefined}>
            {asking && <p className="helper" role="status">One quick check: tick the box to start your chat.</p>}
            <div ref={challengeRef} />
          </div>
          <RadioGroup
            className="ttl-fuse"
            legend="Messages burn after"
            value={ttl}
            onChange={setTtl}
            options={CHAT_TTL_OPTIONS.map((o) => ({ value: o, label: TTL_LABEL[o] }))}
            after={
              <div className="ttl-fuse-line">
                <Fuse left={(CHAT_TTL_OPTIONS.indexOf(ttl) + 1) / CHAT_TTL_OPTIONS.length} />
              </div>
            }
          />
          <p className="helper start-ttl" aria-live="polite">{burnLine(ttl)}</p>
          <p className="error-text" role="alert">{createError}</p>

          {open.length > 0 && (
            <section className="start-return" aria-labelledby={`${ttlId}-r`}>
              <h2 id={`${ttlId}-r`} className="section-label">
                Your open chats
              </h2>
              {/* role="list": Safari drops list semantics under list-style: none. */}
              <ul role="list">
                {open.map((s) => (
                  <li key={s.chatId}>
                    {/* Never the code (D17): when this browser opened it and when it ends. */}
                    <button
                      type="button"
                      className="return-row"
                      aria-label={`Go back to the chat opened ${endsAtLabel(s.createdAt)}, ends ${endsAtLabel(s.chatEndsAt - (s.skewMs ?? 0))}`}
                      onClick={() => openChat(navigate, s.chatId)}
                    >
                      <span>Opened {endsAtLabel(s.createdAt)}</span>
                      <span className="helper">Ends {endsAtLabel(s.chatEndsAt - (s.skewMs ?? 0))}</span>
                    </button>
                  </li>
                ))}
              </ul>
              <p className="helper">
                This browser remembers chats you're still in until they end. Chats stay in the browser you opened them in.
              </p>
            </section>
          )}

          <form className="start-join" onSubmit={(e) => void handleJoin(e)} noValidate>
            <label htmlFor="join-code" className="section-label">Have a link?</label>
            <div className="start-join-row">
              <input
                id="join-code"
                className="field"
                type="text"
                // Not type=url: the browser would refuse a bare code with its own tooltip first.
                inputMode="url"
                value={code}
                onChange={(e) => {
                  // Never re-cased: the invite in a link's fragment is case-sensitive.
                  setCode(e.target.value);
                  setCodeError("");
                }}
                placeholder="Paste the invite link"
                autoComplete="off"
                autoCapitalize="off"
                autoCorrect="off"
                spellCheck={false}
                enterKeyHint="go"
                translate="no"
                aria-invalid={codeError ? true : undefined}
                aria-describedby="join-error"
              />
              <Button type="submit" variant="secondary" loading={checking}>
                Join
              </Button>
            </div>
            <p id="join-error" className="error-text" role="status">{codeError}</p>
          </form>

          <Link to="/links" className="settings-link start-links">
            Contact links, secret requests and notes that burn
          </Link>

          <details className="start-server">
            <summary className="helper">What our server sees</summary>
            <ul className="helper">
              <li>Your messages, encrypted. It can't read them, and they burn on the timer.</li>
              <li>When messages are sent, roughly how long they are, and which messages are view once.</li>
              <li>When you're online or typing, and read receipts if they're on. It passes these on and doesn't store them.</li>
              <li>When you connect, which chat you're in, and your IP address, used only for rate limits and never saved by us.</li>
              <li>Messages you report, sealed so only our reviewer can open them.</li>
              <li>Cloudflare, which runs our server, keeps a 30-day recovery history of what it stores, still encrypted.</li>
            </ul>
            <a href="https://brnr.ashwinsathian.com/privacy" className="settings-link">Privacy policy</a>
          </details>
          <p className="helper start-audit">Messages are end-to-end encrypted. The encryption hasn't been independently audited.</p>
        </div>
      </main>

      <SettingsDrawer
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        themeMode={prefs.themeMode}
        showReadReceipts={prefs.showReadReceipts}
        onThemeChange={setTheme}
        onReadReceiptsChange={setShowReadReceipts}
      />
    </>
  );
}
