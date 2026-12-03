import React, { memo, useCallback, useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Copy, Flag, Trash2, X } from "lucide-react";
import { burnStep, messageKey, type ChatMessage, type Reactions } from "../../chat/state";
import { isUnsent } from "../../lib/messageMerge";
import { endsAtLabel } from "../../lib/ttlCopy";
import { Menu, MenuItem, MenuSeparator } from "../ui/Menu";
import { MessageBubble } from "./MessageBubble";

export const REACTION_EMOJIS = ["🔥", "❤️", "😂", "💀", "👁️"] as const;
const EMPTY: ReadonlyArray<string> = [];
const GROUP_GAP_MS = 2 * 60 * 1000;

type Row = { msg: ChatMessage; mine: boolean; isFirst: boolean; isLast: boolean; date?: string };

const sameDay = (a: Date, b: Date) => a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
function dateLabel(d: Date): string {
  const today = new Date();
  const yesterday = new Date(today);
  yesterday.setDate(today.getDate() - 1);
  if (sameDay(d, today)) return "Today";
  if (sameDay(d, yesterday)) return "Yesterday";
  return d.toLocaleDateString([], { weekday: "long", month: "long", day: "numeric" });
}

export function buildRows(messages: ReadonlyArray<ChatMessage>, selfId: string): Row[] {
  return messages.map((msg, i) => {
    const prev = messages[i - 1];
    const next = messages[i + 1];
    const t = Date.parse(msg.createdAt);
    const near = (o: ChatMessage | undefined, dt: number) => !!o && o.senderDeviceId === msg.senderDeviceId && dt < GROUP_GAP_MS;
    const date = !prev || !sameDay(new Date(msg.createdAt), new Date(prev.createdAt)) ? dateLabel(new Date(msg.createdAt)) : undefined;
    return {
      msg,
      mine: msg.senderDeviceId === selfId,
      isFirst: !near(prev, prev ? t - Date.parse(prev.createdAt) : 0),
      isLast: !near(next, next ? Date.parse(next.createdAt) - t : 0),
      date,
    };
  });
}

type Burn = { step: 0 | 1 | 2 | 3 | null; burnsAt: string | null };
const NO_BURN: Burn = { step: null, burnsAt: null };

/**
 * A delivered message's burn step and time (L7); unsent ones have no clock yet. The time says
 * its day ("tomorrow at 7:25 AM"): a time alone reads as today (ZA11Y-4).
 */
function burnProps(m: ChatMessage, skew: number, serverNow: number, sessionChat: boolean): Burn {
  const expires = m.expiresAt ? Date.parse(m.expiresAt) : NaN;
  if (!Number.isFinite(expires) || m.queued || m.pending || m.sendFailed) return NO_BURN;
  const life = sessionChat ? DAY_MS : expires - Date.parse(m.createdAt);
  return { step: burnStep(expires, life, serverNow), burnsAt: endsAtLabel(expires - skew) };
}

/**
 * Per row: its own burn, and on a run's last bubble the run's first (which burns first, so
 * that is the time and the glyph to show, once). Computed once per message or minute change,
 * not on every render of the page (ZCQ-2).
 */
function burnsOf(rows: ReadonlyArray<Row>, skew: number, serverNow: number, sessionChat: boolean): { own: Burn; group: Burn | null }[] {
  let first: Burn = NO_BURN;
  return rows.map((r) => {
    const own = burnProps(r.msg, skew, serverNow, sessionChat);
    if (r.isFirst) first = own;
    return { own, group: r.isLast && !r.isFirst ? first : null };
  });
}

/** What can be done to one message: the shared Menu and the touch action bar use the same list. */
export type MessageActions = {
  /** Null while not connected: a reaction can't be sent (COR-12). */
  onReact: ((emoji: string, messageId: string) => void) | null;
  onCopy: (text: string) => void;
  onReport: (messageId: string) => void;
  onDelete: (messageId: string) => void;
};

function actionsFor(m: ChatMessage, mine: boolean, a: MessageActions, revealed: boolean) {
  // An unrevealed view-once message offers nothing: copying or reporting it would read it unburned.
  const text = !mine && m.burnAfterReading && !revealed ? null : m.plaintext;
  return {
    react: a.onReact && text !== null && !isUnsent(m) ? a.onReact : null,
    copy: text !== null ? () => a.onCopy(text) : null,
    // View once is never reportable (it would be read without burning, and the preview skips it).
    report: !mine && text !== null && !m.burnAfterReading ? () => a.onReport(m.messageId) : null,
    remove: mine && !isUnsent(m) ? () => a.onDelete(m.messageId) : null,
  };
}

type Props = {
  messages: ReadonlyArray<ChatMessage>;
  selfId: string;
  hiddenCount: number;
  peerSeenMessageId: string | null;
  showReadReceipts: boolean;
  waiting: boolean;
  reactions: Reactions;
  revealed: ReadonlySet<string>;
  peerNickname: string | null;
  selectedId: string | null;
  /** The joined row, and the index of the message it goes before (L3). */
  joinedRow: React.ReactNode;
  joinedIndex: number;
  actions: MessageActions;
  onRetry: (cmid: string) => void;
  onDeleteUnsent: (messageId: string) => void;
  onReveal: (messageId: string) => void;
  onSelect: (messageId: string) => void;
  /** False when it couldn't be sent yet; the message is tried again on the next pass. */
  onReadReceipt: ((messageId: string) => boolean) | null;
  /** The server's clock at the last minute tick (L7), and its offset from ours for clock times. */
  serverNow: number;
  skew: number;
  /** Session chats measure burn against the chat's 24 hours, not the message (Appendix A). */
  sessionChat: boolean;
};

/** How long the burn moment lasts (Appendix A motion); reduced motion keeps 120 ms. */
export const BURN_MS = 700; // --dur-burn in index.css (contrast.test.ts keeps them equal)
/** Many messages leaving at once burn newest first, the flame climbing the log, over this long. */
export const BURN_STAGGER_MS = 400;
/** The whole chat's burn moment: the last ghost starts after the stagger and burns for BURN_MS. */
export const CHAT_BURN_MS = BURN_MS + BURN_STAGGER_MS;
const DAY_MS = 24 * 3_600_000;

/** A message that just left (burned, deleted, expired), shown for the burn moment. */
type Ghost = { key: string; after: string | null; mine: boolean; size: number; lines: number; step: number | null; delay: number };

type ReactionList = { src: ReadonlyMap<string, string>; list: string[] };

/** One list per message, reusing the one before when its reactions are the same map. */
function reactionListsOf(reactions: Reactions, before: ReadonlyMap<string, ReactionList>): Map<string, ReactionList> {
  const next = new Map<string, ReactionList>();
  for (const [id, by] of reactions) {
    const prev = before.get(id);
    next.set(id, prev && prev.src === by ? prev : { src: by, list: [...by.values()] });
  }
  return next;
}

/**
 * The message log (L5): `role=log` around an `<ol>`, so new messages are announced and a
 * receipt or time change is not (A11Y-2). One Menu and one IntersectionObserver for the whole
 * list, and memoised bubbles with stable, id-keyed callbacks (CQ-1, CQ-3).
 */
function List({
  messages,
  selfId,
  hiddenCount,
  peerSeenMessageId,
  showReadReceipts,
  waiting,
  reactions,
  revealed,
  peerNickname,
  selectedId,
  joinedRow,
  joinedIndex,
  actions,
  onRetry,
  onDeleteUnsent,
  onReveal,
  onSelect,
  onReadReceipt,
  serverNow,
  skew,
  sessionChat,
}: Props): React.ReactElement {
  const rows = useMemo(() => buildRows(messages, selfId), [messages, selfId]);
  const burns = useMemo(() => burnsOf(rows, skew, serverNow, sessionChat), [rows, skew, serverNow, sessionChat]);

  // The burn moment (L7): a message that leaves stays as an aria-hidden, text-free ghost of
  // its size for the burn (no plaintext lingers in the DOM, and nothing hidden shows).
  const prev = useRef<Row[]>(rows);
  // The step a leaving message burns at, with the clock as it is now.
  const stepNow = useEffectEvent((m: ChatMessage) => burnProps(m, skew, serverNow, sessionChat).step);
  const [ghosts, setGhosts] = useState<Ghost[]>([]);
  const timers = useRef(new Map<string, ReturnType<typeof setTimeout>>());
  useEffect(() => () => timers.current.forEach(clearTimeout), []);
  useLayoutEffect(() => {
    const keys = new Set(rows.map((r) => messageKey(r.msg)));
    const ids = new Set(rows.map((r) => r.msg.messageId));
    const gone: Ghost[] = [];
    prev.current.forEach((r, i) => {
      const k = messageKey(r.msg);
      if (keys.has(k) || ids.has(r.msg.messageId)) return; // still here, maybe re-keyed
      const before = prev.current.slice(0, i).reverse().find((p) => keys.has(messageKey(p.msg)));
      const len = r.msg.plaintext?.length ?? 12;
      gone.push({
        key: k,
        after: before ? messageKey(before.msg) : null,
        mine: r.mine,
        size: Math.min(len, 40),
        // About as tall as it was (ZUX-9): a long message doesn't collapse to one line first.
        lines: Math.min(Math.ceil(len / 40), 12),
        step: stepNow(r.msg),
        delay: 0,
      });
    });
    const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    // Oldest first in `gone`: the newest (bottom) burns first, so the flame climbs.
    // 50 ms a row, so the rows on screen climb visibly; older ones all go at the cap.
    if (!reduce) gone.forEach((g, i) => (g.delay = Math.min((gone.length - 1 - i) * 50, BURN_STAGGER_MS)));
    prev.current = rows;
    // A message that came back (Undo) drops its ghost; a second removal doesn't double it.
    setGhosts((g) => {
      const kept = g.filter((x) => !keys.has(x.key) && !gone.some((n) => n.key === x.key));
      return gone.length || kept.length !== g.length ? [...kept, ...gone] : g;
    });
    for (const g of gone) {
      clearTimeout(timers.current.get(g.key));
      timers.current.set(
        g.key,
        setTimeout(() => {
          timers.current.delete(g.key);
          setGhosts((all) => all.filter((x) => x !== g));
        }, reduce ? 120 : BURN_MS + g.delay),
      );
    }
  }, [rows, sessionChat]);
  const anchored = useMemo(() => new Set(rows.map((r) => messageKey(r.msg))), [rows]);
  // A ghost whose neighbour also went sits at the top rather than vanish.
  const ghostsAfter = (key: string | null) =>
    ghosts
      .filter((g) => (key === null ? g.after === null || !anchored.has(g.after) : g.after === key))
      .map((g) => (
        <li key={`ghost-${g.key}`} className={`msg ${g.mine ? "msg-mine" : "msg-theirs"} msg-burning`} aria-hidden="true" style={{ "--burn-delay": `${g.delay}ms` } as React.CSSProperties}>
          <div
            className={`bubble ${g.mine ? "bubble-mine" : "bubble-theirs"}`}
            data-step={g.step ?? undefined}
            style={{ inlineSize: `${g.size}ch`, minBlockSize: `calc(${g.lines} * var(--leading-base) + 2 * var(--sp-2))` }}
          >
            {"\u00a0"}
          </div>
        </li>
      ));
  // Same array per message while its own reactions don't change, so memo holds for the rest.
  // The lists are rebuilt while rendering when `reactions` changes, from the ones before.
  const [lists, setLists] = useState(() => ({ reactions, byId: reactionListsOf(reactions, new Map()) }));
  if (lists.reactions !== reactions) setLists({ reactions, byId: reactionListsOf(reactions, lists.byId) });
  const reactionLists = lists.byId;

  // One shared Menu, anchored to whichever bubble asked (CQ-3).
  const [menuFor, setMenuFor] = useState<string | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const anchor = useRef<HTMLElement | null>(null);
  const pressed = useRef(false);
  useEffect(() => {
    const down = () => (pressed.current = true);
    const up = () => (pressed.current = false);
    window.addEventListener("pointerdown", down, true);
    window.addEventListener("pointerup", up, true);
    window.addEventListener("pointercancel", up, true);
    return () => {
      window.removeEventListener("pointerdown", down, true);
      window.removeEventListener("pointerup", up, true);
      window.removeEventListener("pointercancel", up, true);
    };
  }, []);
  const onOpenActions = useCallback((id: string, el: HTMLElement) => {
    // Another message's menu is open: close it first, so it reopens placed at the new one.
    setMenuOpen(false);
    anchor.current = el;
    setMenuFor(id);
    // Only once no button or finger is down: a popover shown mid-press (right-click,
    // long-press) is light-dismissed by the release.
    const show = () => setTimeout(() => setMenuOpen(true), 0);
    if (!pressed.current) return show();
    const done = () => {
      window.removeEventListener("pointerup", done);
      window.removeEventListener("pointercancel", done);
      show();
    };
    window.addEventListener("pointerup", done);
    window.addEventListener("pointercancel", done);
  }, []);
  const target = menuFor ? messages.find((m) => m.messageId === menuFor) : undefined;
  const can = target ? actionsFor(target, target.senderDeviceId === selfId, actions, revealed.has(target.messageId)) : null;
  // The message went (burned, deleted, expired) while its menu was open.
  if (menuOpen && !target) setMenuOpen(false);

  // One IntersectionObserver for read receipts: a received message counts once half of it shows.
  const receipt = useRef(onReadReceipt);
  useLayoutEffect(() => {
    receipt.current = onReadReceipt;
  }, [onReadReceipt]);
  const sent = useRef(new Set<string>());
  const io = useRef<IntersectionObserver | null>(null);
  const observe = useCallback((el: HTMLElement | null) => {
    if (!el) return;
    io.current ??= new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          const id = (e.target as HTMLElement).dataset.id;
          if (!e.isIntersecting || !id || sent.current.has(id) || !receipt.current) continue;
          // Only counted once it went; offline or receipts off, it waits for the next pass.
          if (!receipt.current(id)) continue;
          sent.current.add(id);
          io.current?.unobserve(e.target);
        }
      },
      { threshold: 0.5 },
    );
    io.current.observe(el);
  }, []);
  useEffect(() => () => io.current?.disconnect(), []);
  // Receipts switched on, or the connection came back: look again at what is already on screen
  // (an observer only reports changes, and these messages haven't moved).
  const listRef = useRef<HTMLOListElement>(null);
  useEffect(() => {
    if (!onReadReceipt || !io.current) return;
    for (const el of listRef.current?.querySelectorAll<HTMLElement>("li.msg-theirs[data-id]") ?? []) {
      if (sent.current.has(el.dataset.id!)) continue;
      io.current.unobserve(el);
      io.current.observe(el);
    }
  }, [onReadReceipt]);

  // One flat, keyed list (ZA11Y-2): the joined row and the date separators are children of the
  // <ol> with their own keys, so a new or deleted message never remounts them (and the log never
  // reads them, or the code, again). A day's separator goes before the joined row (ZUX-14).
  const items: React.ReactNode[] = [];
  rows.forEach((r, i) => {
    const { own, group } = burns[i]!;
    if (r.date)
      items.push(
        <li key={`date-${r.date}`} className="date-sep meta">
          {r.date}
        </li>,
      );
    if (i === joinedIndex) items.push(<React.Fragment key="joined">{joinedRow}</React.Fragment>);
    items.push(
      // Keyed by cmid first: the ack gives our message a new id, and a remount would make the
      // log announce it twice.
      <MessageBubble
        key={messageKey(r.msg)}
        msg={r.msg}
        mine={r.mine}
        isFirst={r.isFirst}
        isLast={r.isLast}
        seen={r.mine && peerSeenMessageId === r.msg.messageId}
        showReadReceipts={showReadReceipts}
        waitingForContact={waiting}
        reactions={reactionLists.get(r.msg.messageId)?.list ?? EMPTY}
        senderNickname={r.mine ? null : peerNickname}
        revealed={revealed.has(r.msg.messageId)}
        selected={selectedId === r.msg.messageId}
        onRetry={onRetry}
        onDeleteUnsent={onDeleteUnsent}
        onReveal={onReveal}
        onOpenActions={onOpenActions}
        onSelect={onSelect}
        observe={observe}
        step={own.step}
        burnsAt={own.burnsAt}
        groupStep={group?.step ?? null}
        groupBurnsAt={group?.burnsAt ?? null}
      />,
      ...ghostsAfter(messageKey(r.msg)),
    );
  });
  if (joinedIndex === rows.length) items.push(<React.Fragment key="joined">{joinedRow}</React.Fragment>);

  return (
    <>
      <ol className="msg-list" ref={listRef}>
        {ghostsAfter(null)}
        {hiddenCount > 0 && (
          <li className="meta date-sep">
            {hiddenCount === 1 ? "1 earlier message can't be shown in this tab." : `${hiddenCount} earlier messages can't be shown in this tab.`}
          </li>
        )}
        {items}
      </ol>

      {/* Outside the log (ZA11Y-1): opening it must not read as new messages. It is a popover in
          the top layer, so where it sits in the DOM doesn't move it on screen. */}
      {createPortal(
      <Menu
        id="message-actions"
        label="Message actions"
        open={menuOpen}
        onOpenChange={setMenuOpen}
        anchorRef={anchor}
        align={target && target.senderDeviceId === selfId ? "end" : "start"}
      >
        {can?.react && (
          <div className="menu-reactions" role="group" aria-label="Reactions">
            {REACTION_EMOJIS.map((emoji) => (
              <MenuItem key={emoji} className="menu-reaction" aria-label={`React with ${emoji}`} onSelect={() => can.react!(emoji, target!.messageId)}>
                {emoji}
              </MenuItem>
            ))}
          </div>
        )}
        {can?.copy && (
          <MenuItem icon={<Copy size={16} />} onSelect={can.copy}>
            Copy text
          </MenuItem>
        )}
        {(can?.report || can?.remove) && <MenuSeparator />}
        {/* Report isn't destructive (UX-19); the destructive item comes last. */}
        {can?.report && (
          <MenuItem icon={<Flag size={16} />} onSelect={can.report}>
            Report
          </MenuItem>
        )}
        {can?.remove && (
          <MenuItem icon={<Trash2 size={16} />} danger onSelect={can.remove}>
            Delete for both
          </MenuItem>
        )}
      </Menu>,
      document.body,
      )}
    </>
  );
}

export const MessageList = memo(List);

/**
 * Touch: the selected message's actions above the composer (O5, UX-7), like other messengers,
 * instead of an always-visible button on every bubble. Escape or Done clears the selection.
 */
export function MessageActionBar({
  message,
  mine,
  revealed,
  actions,
  onDone,
}: {
  message: ChatMessage;
  mine: boolean;
  revealed: boolean;
  actions: MessageActions;
  onDone: () => void;
}): React.ReactElement {
  const can = actionsFor(message, mine, actions, revealed);
  const words = message.plaintext?.split(/\s+/).slice(0, 4).join(" ") ?? "";
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => ref.current?.querySelector<HTMLElement>("button")?.focus({ preventScroll: true }), [message.messageId]);
  const run = (fn: () => void) => () => {
    fn();
    onDone();
  };
  return (
    <div
      ref={ref}
      className="action-bar"
      role="group"
      aria-label={words ? `Actions for: ${words}` : "Message actions"}
      onKeyDown={(e) => {
        if (e.key !== "Escape") return;
        e.preventDefault(); // handled: not the first press of a quick exit
        onDone();
      }}
    >
      {can.react && (
        <div className="menu-reactions" role="group" aria-label="Reactions">
          {REACTION_EMOJIS.map((emoji) => (
            <button key={emoji} type="button" className="menu-reaction" aria-label={`React with ${emoji}`} onClick={run(() => can.react!(emoji, message.messageId))}>
              {emoji}
            </button>
          ))}
        </div>
      )}
      <div className="action-bar-row">
        {can.copy && (
          <button type="button" className="action-bar-btn" onClick={run(can.copy)}>
            <Copy size={16} aria-hidden="true" />
            Copy
          </button>
        )}
        {can.report && (
          <button type="button" className="action-bar-btn" onClick={run(can.report)}>
            <Flag size={16} aria-hidden="true" />
            Report
          </button>
        )}
        {can.remove && (
          <button type="button" className="action-bar-btn action-bar-danger" onClick={run(can.remove)}>
            <Trash2 size={16} aria-hidden="true" />
            Delete for both
          </button>
        )}
        <button type="button" className="action-bar-btn" onClick={onDone} aria-label="Done">
          <X size={16} aria-hidden="true" />
        </button>
      </div>
    </div>
  );
}
