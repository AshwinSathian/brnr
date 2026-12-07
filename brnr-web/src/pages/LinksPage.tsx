import React, { useCallback, useEffect, useId, useState } from "react";
import { useNavigate } from "react-router-dom";
import { ArrowLeft, Bell, BellOff, Copy, KeyRound, Pause, Play, Plus, Trash2 } from "lucide-react";
import { DROP_LABEL_MAX, DROP_MAX_TEXT, DROP_TTL_OPTIONS, type ChatTtlOption, type DropTtlOption, type KnockPayload } from "@brnr/contracts";
import { openSealed } from "@brnr/contracts/seal";
import { createAlias, createNote, createRequest, dropStatus, manageDrop, takeItems, takeMany, type OwnedDrop } from "../api/drops";
import { apiErrorKind } from "../api/client";
import { Button } from "../components/ui/Button";
import { QrCode } from "../components/ui/QrCode";
import { RadioGroup } from "../components/ui/RadioGroup";
import { ToastContainer, useToast } from "../components/ui/Toast";
import { chatLink } from "../lib/chatCode";
import { forgetKnock, forgetLink, listKnocks, listLinks, saveKnocks, saveLink, type StoredKnock } from "../lib/links";
import { BackupError, hasBackup, parseJson, passkeysSupported, restoreBackup, startBackup, syncBackup } from "../lib/backup";
import { currentEndpoint, pushState, subscribe, unsubscribe, type PushState } from "../lib/push";
import { copyText } from "../lib/share";
import { DROP_TTL_LABEL, endsAtLabel } from "../lib/ttlCopy";

const REQUEST_POLL_MS = 5_000;

type Toast = ReturnType<typeof useToast>["show"];

function isKnock(v: unknown): v is KnockPayload {
  const k = v as Partial<KnockPayload> | null;
  return !!k && k.v === 1 && typeof k.code === "string" && typeof k.commitment === "string" && typeof k.psk === "string" && typeof k.ttl === "string";
}

function failLine(err: unknown, what: string): string {
  return apiErrorKind(err) === "busy" ? "Too many tries from this network. Wait a minute, then try again." : `Couldn't ${what}. Check your connection, then try again.`;
}

/**
 * `/links`: this browser's links (docs/plans/drops/PLAN.md). Contact links that start chats with
 * you, a request link that asks someone for one secret, and a note readable once. Keys stay in
 * this browser (lib/links.ts); BRNR's server holds only sealed items and SHA-256 of each secret.
 */
export function LinksPage(): React.ReactElement {
  const navigate = useNavigate();
  const { toasts, show, dismiss } = useToast();
  return (
    <>
      <title>Your links · BRNR</title>
      <meta name="robots" content="noindex" />
      <main className="links">
        <header className="links-head">
          <button type="button" className="icon-btn icon-btn-round" onClick={() => void navigate("/")} aria-label="Back to start">
            <ArrowLeft size={18} aria-hidden="true" className="icon-dir" />
          </button>
          <h1 className="ended-title">Your links</h1>
        </header>
        <ContactLinks toast={show} />
        <AskForSecret toast={show} />
        <SendNote toast={show} />
        <p className="helper links-foot">
          Links and their keys live in this browser. Clearing its data loses your contact links, unless you backed them up with
          a passkey. The encryption hasn't been independently audited.
        </p>
      </main>
      <ToastContainer toasts={toasts} onDismiss={dismiss} />
    </>
  );
}

function CopyRow({ link, toast, label }: { link: string; toast: Toast; label: string }): React.ReactElement {
  return (
    <div className="links-row">
      <code className="links-url mono" translate="no">{link}</code>
      <Button
        variant="secondary"
        icon={<Copy size={16} />}
        aria-label={`Copy ${label}`}
        onClick={() => void copyText(link).then((r) => toast(r === "copied" ? { message: "Link copied", kind: "success" } : { message: "Couldn't copy the link.", kind: "error" }))}
      >
        Copy
      </Button>
    </div>
  );
}

// ── Contact links ────────────────────────────────────────────────────────────

function ContactLinks({ toast }: { toast: Toast }): React.ReactElement {
  const navigate = useNavigate();
  const labelId = useId();
  const [links, setLinks] = useState<OwnedDrop[]>([]);
  const [knocks, setKnocks] = useState<StoredKnock[]>([]);
  const [paused, setPaused] = useState<Record<string, boolean>>({});
  const [label, setLabel] = useState("");
  const [busy, setBusy] = useState(false);
  const [push, setPush] = useState<PushState>("unsupported");
  const [shownQr, setShownQr] = useState<string | null>(null);

  /**
   * Takes every link's waiting knocks into this browser, and learns which links are paused or gone.
   * Knocks stay on BRNR until they are saved here, then are acked: a lost response or a closed tab
   * loses none.
   */
  const load = useCallback(async () => {
    const mine = (await listLinks()).filter((l) => l.kind === "alias");
    const taken: StoredKnock[] = [];
    const states: Record<string, boolean> = {};
    const gone: string[] = [];
    const acks: Record<string, string[]> = {};
    const results = mine.length ? await takeMany(mine.map((l) => ({ ...l, keep: true }))) : [];
    for (const l of mine) {
      const res = results.find((x) => x.dropId === l.dropId);
      if (!res) continue;
      if (res.ok) {
        const r = res.take;
        states[l.dropId] = r.state === "paused";
        for (const item of r.items) {
          (acks[l.dropId] ??= []).push(item.id);
          const text = l.sk ? openSealed(l.sk, item.sealed, { kind: "alias", dropId: l.dropId }) : null;
          const payload = parseJson(text);
          // One that doesn't open or parse was sealed wrong or tampered with: dropped.
          if (isKnock(payload)) taken.push({ id: item.id, dropId: l.dropId, at: item.at, payload });
        }
      } else if (res.status === 403) {
        // 403 is the server's word for a link that is closed or expired: it can't come back.
        await forgetLink(l.dropId);
        gone.push(l.dropId);
      }
    }
    if (taken.length) await saveKnocks(taken);
    // Saved (or unreadable, so dropped): BRNR can let them go. A failed ack is retried next load.
    const acked = mine.filter((l) => acks[l.dropId]).map((l) => ({ ...l, keep: true, ack: acks[l.dropId] }));
    if (acked.length) await takeMany(acked).catch(() => undefined);
    if (gone.length) await syncBackup(gone).catch(() => undefined);
    return { links: (await listLinks()).filter((l) => l.kind === "alias"), states, knocks: await listKnocks() };
  }, []);

  const apply = useCallback((r: Awaited<ReturnType<typeof load>>) => {
    setLinks(r.links);
    setPaused(r.states);
    setKnocks(r.knocks);
  }, []);
  const refresh = useCallback(() => load().then(apply), [load, apply]);

  useEffect(() => {
    void load().then(apply, () => toast({ message: "Couldn't check your contact links. Check your connection.", kind: "error" }));
    void pushState().then(setPush);
    const onVisible = () => document.visibilityState === "visible" && void load().then(apply, () => undefined);
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [load, apply, toast]);

  async function create(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    try {
      const d = await createAlias(label.trim() || "Contact link");
      await saveLink(d);
      const endpoint = push === "on" ? await currentEndpoint() : null;
      if (endpoint) await manageDrop(d, "subscribe", endpoint).catch(() => undefined);
      await syncBackup().catch(() => toast({ message: "Made the link, but couldn't update its passkey backup. Make or close a link to try again.", kind: "error" }));
      setLabel("");
      setShownQr(d.dropId);
      await refresh();
    } catch (err) {
      toast({ message: failLine(err, "make the link"), kind: "error" });
    } finally {
      setBusy(false);
    }
  }

  async function togglePush() {
    const mine = links;
    if (push === "on") {
      const endpoint = await unsubscribe();
      if (endpoint) await Promise.all(mine.map((l) => manageDrop(l, "unsubscribe", endpoint).catch(() => undefined)));
      return setPush("off");
    }
    const endpoint = await subscribe();
    if (!endpoint) {
      setPush(await pushState());
      return toast({ message: "Notifications are off for BRNR in this browser.", kind: "error" });
    }
    const results = await Promise.allSettled(mine.map((l) => manageDrop(l, "subscribe", endpoint)));
    setPush("on");
    if (results.some((r) => r.status === "rejected")) toast({ message: "Couldn't turn on notices for every link. Try again.", kind: "error" });
  }

  async function setLinkPaused(l: OwnedDrop, pause: boolean) {
    try {
      await manageDrop(l, pause ? "pause" : "resume");
      setPaused((p) => ({ ...p, [l.dropId]: pause }));
    } catch (err) {
      toast({ message: failLine(err, pause ? "pause the link" : "turn the link back on"), kind: "error" });
    }
  }

  async function close(l: OwnedDrop) {
    if (!confirm(`Close "${l.label}"? Anyone who has this link can't reach you with it again.`)) return;
    try {
      await manageDrop(l, "close");
    } catch (err) {
      if ((err as { status?: number }).status !== 403) return toast({ message: failLine(err, "close the link"), kind: "error" });
    }
    await forgetLink(l.dropId);
    await syncBackup([l.dropId]).catch(() => undefined);
    await refresh();
  }

  async function open(k: StoredKnock) {
    await forgetKnock(k.id);
    const url = new URL(chatLink(k.payload.code, k.payload.ttl as ChatTtlOption, { commitment: k.payload.commitment, psk: k.payload.psk }));
    void navigate(url.pathname + url.hash);
  }

  const labelOf = (dropId: string) => links.find((l) => l.dropId === dropId)?.label ?? "a closed link";

  return (
    <section className="links-section" aria-labelledby={`${labelId}-h`}>
      <h2 id={`${labelId}-h`} className="section-label">Contact links</h2>
      <p className="helper">
        Put one in a bio, a listing or a profile. Each person who opens it starts a new chat with you, without your number.
        Close a link and it stops working for everyone who has it.
      </p>

      {knocks.length > 0 && (
        <ul role="list" className="links-knocks" aria-label="Chats waiting for you">
          {knocks.map((k) => (
            <li key={k.id} className="links-knock">
              <div>
                <p className="body-text">{k.payload.note ? `“${k.payload.note}”` : "Someone wants to chat."}</p>
                <p className="helper">
                  Via {labelOf(k.dropId)}, {endsAtLabel(k.at)}
                </p>
              </div>
              <Button onClick={() => void open(k)}>Open chat</Button>
            </li>
          ))}
        </ul>
      )}

      <ul role="list" className="links-list">
        {links.map((l) => (
          <li key={l.dropId} className="links-item">
            <p className="body-text links-label">
              {l.label} {paused[l.dropId] && <span className="helper">(paused)</span>}
            </p>
            <CopyRow link={l.link} toast={toast} label={l.label} />
            {shownQr === l.dropId && <QrCode text={l.link} label={`QR code for ${l.label}`} />}
            <div className="start-row">
              <Button variant="text" onClick={() => setShownQr(shownQr === l.dropId ? null : l.dropId)}>
                {shownQr === l.dropId ? "Hide QR" : "Show QR"}
              </Button>
              <Button variant="text" icon={paused[l.dropId] ? <Play size={16} /> : <Pause size={16} />} onClick={() => void setLinkPaused(l, !paused[l.dropId])}>
                {paused[l.dropId] ? "Resume" : "Pause"}
              </Button>
              <Button variant="text" icon={<Trash2 size={16} />} onClick={() => void close(l)}>
                Close
              </Button>
            </div>
          </li>
        ))}
      </ul>

      <form className="start-join" onSubmit={(e) => void create(e)} noValidate>
        <label htmlFor={labelId} className="section-label">New contact link</label>
        <div className="start-join-row">
          <input
            id={labelId}
            className="field"
            value={label}
            maxLength={DROP_LABEL_MAX}
            onChange={(e) => setLabel(e.target.value)}
            placeholder="Where you'll post it, like “Bike listing”"
            autoComplete="off"
          />
          <Button type="submit" icon={<Plus size={16} />} loading={busy}>
            Make
          </Button>
        </div>
        <p className="helper">Only you see this name.</p>
      </form>

      {push !== "unsupported" && links.length > 0 && (
        <Button variant="secondary" icon={push === "on" ? <BellOff size={16} /> : <Bell size={16} />} onClick={() => void togglePush()} aria-disabled={push === "blocked" || undefined}>
          {push === "on" ? "Turn off notices" : push === "blocked" ? "Notices are blocked in this browser" : "Notify me of new chats"}
        </Button>
      )}
      <PasskeyBackup hasLinks={links.length > 0} toast={toast} onRestored={refresh} />
    </section>
  );
}

const BACKUP_FAIL: Record<BackupError["reason"], string> = {
  unsupported: "This passkey can't hold a backup. Try the passkeys built into your phone or computer.",
  none: "That passkey has no backup here. It may be one you made for something else, or unused for 30 days.",
  cancelled: "Nothing changed: the passkey sheet was closed.",
};

/**
 * Back up contact links to a passkey, or restore them from one (lib/backup.ts). A synced passkey
 * brings the links to the person's other devices; nothing about the passkey reaches BRNR's server.
 */
function PasskeyBackup({ hasLinks, toast, onRestored }: { hasLinks: boolean; toast: Toast; onRestored: () => Promise<void> }): React.ReactElement | null {
  const [on, setOn] = useState(false);
  const [busy, setBusy] = useState<"backup" | "restore" | null>(null);
  useEffect(() => void hasBackup().then(setOn, () => undefined), []);
  if (!passkeysSupported()) return null;

  async function run(kind: "backup" | "restore") {
    setBusy(kind);
    try {
      if (kind === "backup") {
        await startBackup();
        toast({ message: "Backed up. Use this passkey to restore your contact links on another device.", kind: "success" });
      } else {
        const added = await restoreBackup();
        await onRestored();
        toast({ message: added === 1 ? "Restored 1 contact link." : `Restored ${added} contact links.`, kind: "success" });
      }
      setOn(true);
    } catch (err) {
      toast({ message: err instanceof BackupError ? BACKUP_FAIL[err.reason] : failLine(err, kind === "backup" ? "back up your links" : "restore your links"), kind: "error" });
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="links-backup">
      <p className="helper">
        {on ? "Backed up to a passkey. New and closed links update the backup." : "Back up your contact links to a passkey, then restore them on any device it syncs to."}
      </p>
      <div className="start-row">
        {!on && hasLinks && (
          <Button variant="secondary" icon={<KeyRound size={16} />} loading={busy === "backup"} onClick={() => void run("backup")}>
            Back up with a passkey
          </Button>
        )}
        <Button variant="text" loading={busy === "restore"} onClick={() => void run("restore")}>
          Restore from a passkey
        </Button>
      </div>
    </div>
  );
}

// ── Ask for a secret ─────────────────────────────────────────────────────────

function AskForSecret({ toast }: { toast: Toast }): React.ReactElement {
  const id = useId();
  const [label, setLabel] = useState("");
  const [ttl, setTtl] = useState<DropTtlOption>("1h");
  const [req, setReq] = useState<OwnedDrop | null>(null);
  const [state, setState] = useState<"waiting" | "filled" | "gone">("waiting");
  const [answer, setAnswer] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // While the request is open on this page, check every few seconds whether it was answered.
  useEffect(() => {
    if (!req || state !== "waiting") return;
    const t = setInterval(() => {
      void dropStatus(req.dropId).then(
        (s) => s.state === "filled" && setState("filled"),
        (err: unknown) => (err as { status?: number }).status === 410 && setState("gone"),
      );
    }, REQUEST_POLL_MS);
    return () => clearInterval(t);
  }, [req, state]);

  async function make(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    try {
      setReq(await createRequest(label.trim(), ttl));
      setState("waiting");
      setAnswer(null);
    } catch (err) {
      toast({ message: failLine(err, "make the request"), kind: "error" });
    } finally {
      setBusy(false);
    }
  }

  async function reveal() {
    if (!req?.sk) return;
    setBusy(true);
    try {
      // keep, then ack once it's on screen: a lost response doesn't lose the answer.
      const r = await takeItems(req, { keep: true });
      const item = r.items[0];
      const text = item ? openSealed(req.sk, item.sealed, { kind: "request", dropId: req.dropId }) : null;
      if (text === null) toast({ message: "The answer couldn't be opened. Ask them to send it again with a new link.", kind: "error" });
      setAnswer(text);
      if (item) void takeItems(req, { keep: true, ack: [item.id] }).catch(() => undefined);
    } catch (err) {
      toast({ message: failLine(err, "open the answer"), kind: "error" });
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="links-section" aria-labelledby={`${id}-h`}>
      <h2 id={`${id}-h`} className="section-label">Ask for a secret</h2>
      <p className="helper">A link someone uses once to send you a password, a key or an address. It's encrypted in their browser for this one.</p>
      {!req ? (
        <form className="drop-form" onSubmit={(e) => void make(e)} noValidate>
          <label htmlFor={id} className="section-label">What are you asking for?</label>
          <input id={id} className="field" value={label} maxLength={DROP_LABEL_MAX} onChange={(e) => setLabel(e.target.value)} placeholder="Wi-Fi password" autoComplete="off" />
          <RadioGroup legend="Link works for" value={ttl} onChange={setTtl} options={DROP_TTL_OPTIONS.map((o) => ({ value: o, label: DROP_TTL_LABEL[o] }))} />
          <Button type="submit" loading={busy}>Make request link</Button>
        </form>
      ) : (
        <>
          <CopyRow link={req.link} toast={toast} label="request link" />
          {answer !== null ? (
            <>
              <pre className="drop-note mono" translate="no">{answer}</pre>
              <div className="start-row">
                <Button variant="secondary" icon={<Copy size={16} />} onClick={() => void copyText(answer).then((r) => toast(r === "copied" ? { message: "Copied", kind: "success" } : { message: "Couldn't copy it.", kind: "error" }))}>
                  Copy
                </Button>
                <Button variant="text" onClick={() => setReq(null)}>Done</Button>
              </div>
              <p className="helper">It's gone from BRNR's server. Leaving this page burns the last copy.</p>
            </>
          ) : state === "filled" ? (
            <Button loading={busy} onClick={() => void reveal()}>Open the answer</Button>
          ) : state === "gone" ? (
            <p className="helper" role="status">This request expired before anyone answered.</p>
          ) : (
            <p className="helper" role="status">Waiting for an answer. Keep this page open: the key to open it lives here.</p>
          )}
        </>
      )}
    </section>
  );
}

// ── Send a note ──────────────────────────────────────────────────────────────

function SendNote({ toast }: { toast: Toast }): React.ReactElement {
  const id = useId();
  const [text, setText] = useState("");
  const [ttl, setTtl] = useState<DropTtlOption>("24h");
  const [link, setLink] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function make(e: React.FormEvent) {
    e.preventDefault();
    if (busy || !text) return;
    setBusy(true);
    try {
      setLink((await createNote(text, ttl)).link);
      setText("");
    } catch (err) {
      toast({ message: failLine(err, "make the note"), kind: "error" });
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="links-section" aria-labelledby={`${id}-h`}>
      <h2 id={`${id}-h`} className="section-label">Send a note that burns</h2>
      <p className="helper">One person opens it once, then it's gone. The key is in the link, never on BRNR's server.</p>
      {link ? (
        <>
          <CopyRow link={link} toast={toast} label="note link" />
          <p className="helper">This is the only time BRNR shows this link.</p>
          <Button variant="text" onClick={() => setLink(null)}>Write another</Button>
        </>
      ) : (
        <form className="drop-form" onSubmit={(e) => void make(e)} noValidate>
          <label htmlFor={id} className="section-label">Note</label>
          <textarea id={id} className="field drop-text" rows={3} value={text} maxLength={DROP_MAX_TEXT} onChange={(e) => setText(e.target.value)} autoComplete="off" spellCheck={false} />
          <RadioGroup legend="Burns unread after" value={ttl} onChange={setTtl} options={DROP_TTL_OPTIONS.map((o) => ({ value: o, label: DROP_TTL_LABEL[o] }))} />
          <Button type="submit" loading={busy} aria-disabled={!text || undefined}>Make note link</Button>
        </form>
      )}
    </section>
  );
}
