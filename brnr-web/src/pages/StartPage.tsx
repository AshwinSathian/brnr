import React, { useEffect, useId, useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { CHAT_TTL_OPTIONS, type ChatTtlOption } from "@brnr/contracts";
import { Plus, Settings } from "lucide-react";
import { Button } from "../components/ui/Button";
import { RadioGroup } from "../components/ui/RadioGroup";
import { SettingsDrawer } from "../components/settings/SettingsDrawer";
import { usePreferences } from "../hooks/usePreferences";
import { checkChatAvailability, createChat } from "../api/chats";
import { apiErrorKind } from "../api/client";
import { ensureSeat, getSeat, listSeats, type SeatRecord } from "../crypto/e2ee";
import { exitStillHides, openSeats } from "../lib/returnList";
import { exitedAt, forgetExit } from "../lib/quickExit";
import { parseInvite } from "../lib/chatCode";
import { openChat } from "../lib/openChat";
import { BURN_CAP_LINE, burnLine, endsAtLabel, TTL_LABEL } from "../lib/ttlCopy";

const BUSY = "BRNR is busy right now. Try again in a minute.";

/**
 * One action (O5, UX-1): Start a chat, with the timer behind a disclosure and one field for a
 * code or a pasted link. Nothing here calls the API until a button is pressed (WQ-4).
 */
export function StartPage(): React.ReactElement {
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const { prefs, setTheme, setShowReadReceipts } = usePreferences();
  const ttlId = useId();

  const [code, setCode] = useState("");
  const [codeError, setCodeError] = useState("");
  const [ttl, setTtl] = useState<ChatTtlOption>("24h");
  const [ttlOpen, setTtlOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [checking, setChecking] = useState(false);
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState("");
  // Chats this browser is still in (D17), from local seats only: no call at launch.
  const [open, setOpen] = useState<SeatRecord[]>([]);
  useEffect(() => {
    let live = true;
    // A quick exit hides every chat opened before it, in every tab (O6): you need the code.
    const since = exitedAt();
    void listSeats().then(
      (s) => {
        const now = Date.now();
        if (since && !exitStillHides(s, now, since)) forgetExit();
        if (live) setOpen(openSeats(s, now, since));
      },
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, []);

  /** Normalise → (this browser's own seat: straight in) → availability → claim on /chat. */
  async function handleJoin(e: React.FormEvent) {
    e.preventDefault();
    const invite = parseInvite(code.trim());
    if (!invite) {
      setCodeError("That isn't a BRNR code or link. Codes are 12 letters and numbers.");
      return;
    }
    const id = invite.code;
    setChecking(true);
    setCodeError("");
    try {
      if (await getSeat(id)) return openChat(navigate, id);
      const status = await checkChatAvailability(id);
      if (status === "not_found") setCodeError("No chat with that code. Check it with your contact.");
      else if (status === "unavailable") setCodeError("That chat already has two people, or it has ended.");
      else {
        await ensureSeat(id);
        openChat(navigate, id);
      }
    } catch (err) {
      setCodeError(apiErrorKind(err) === "busy" ? BUSY : "Couldn't check that code. Check your connection, then try again.");
    } finally {
      setChecking(false);
    }
  }

  async function handleNew() {
    setCreating(true);
    setCreateError("");
    try {
      openChat(navigate, await createChat(ttl));
    } catch (err) {
      setCreateError(apiErrorKind(err) === "busy" ? BUSY : "Couldn't start a chat. Check your connection, then try again.");
      setCreating(false);
    }
  }

  return (
    <>
      <title>BRNR: burner chats for two</title>
      <link rel="canonical" href="https://brnr.ashwinsathian.com/" />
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
            Send one link and they join from their browser, without an app or an account. {BURN_CAP_LINE}
          </p>
        </header>

        <div className="start-stack">
          <Button block icon={<Plus size={18} />} loading={creating} onClick={() => void handleNew()}>
            Start a chat
          </Button>
          <p className="helper start-ttl">
            <span>{burnLine(ttl)}</span>
            <button
              type="button"
              className="link-btn"
              aria-expanded={ttlOpen}
              aria-controls={ttlId}
              onClick={() => setTtlOpen((v) => !v)}
            >
              {ttlOpen ? "Done" : "Change"}
            </button>
          </p>
          <div id={ttlId} className="card" hidden={!ttlOpen}>
            <RadioGroup
              legend="Messages burn after"
              value={ttl}
              onChange={setTtl}
              options={CHAT_TTL_OPTIONS.map((o) => ({ value: o, label: TTL_LABEL[o] }))}
            />
          </div>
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
                This browser remembers chats you're still in until they end. Chats opened in Safari stay in Safari.
              </p>
            </section>
          )}

          <form className="start-join" onSubmit={(e) => void handleJoin(e)} noValidate>
            <label htmlFor="join-code" className="section-label">Have a code or link?</label>
            <div className="start-join-row">
              <input
                id="join-code"
                className="field mono"
                value={code}
                onChange={(e) => {
                  // One case everywhere (UX-12): codes are lowercase. Mid-string edits wait for
                  // blur, so the caret doesn't jump.
                  const v = e.target.value;
                  setCode(e.target.selectionStart === v.length ? v.toLowerCase() : v);
                  setCodeError("");
                }}
                onBlur={() => setCode((v) => v.toLowerCase())}
                placeholder="xxxx xxxx xxxx"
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

          <details className="start-server">
            <summary className="helper">What our server sees</summary>
            <ul className="helper">
              <li>Your messages, encrypted. It can't read them, and they burn on the timer.</li>
              <li>When messages are sent, and roughly how long they are.</li>
              <li>When you connect, which chat you're in, and your IP address, used for rate limits.</li>
              <li>Your nickname, if you set one.</li>
            </ul>
            <Link to="/privacy" className="settings-link">Privacy policy</Link>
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
