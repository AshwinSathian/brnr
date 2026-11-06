import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Copy, Flag, Trash2, X } from "lucide-react";
import { messageKey, type ChatMessage, type Reactions } from "../../chat/state";
import { isUnsent } from "../../lib/messageMerge";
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
};

/**
 * The message log (L5): `role=log` around an `<ol>`, so new messages are announced and a
 * receipt or time change is not (A11Y-2). One Menu and one IntersectionObserver for the whole
 * list, and memoised bubbles with stable, id-keyed callbacks (CQ-1, CQ-3).
 */
export function MessageList({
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
}: Props): React.ReactElement {
  const rows = useMemo(() => buildRows(messages, selfId), [messages, selfId]);
  // Same array per message while its own reactions don't change, so memo holds for the rest.
  const listCache = useRef(new Map<string, { src: ReadonlyMap<string, string>; list: string[] }>());
  const reactionLists = useMemo(() => {
    const next = new Map<string, { src: ReadonlyMap<string, string>; list: string[] }>();
    for (const [id, by] of reactions) {
      const prev = listCache.current.get(id);
      next.set(id, prev && prev.src === by ? prev : { src: by, list: [...by.values()] });
    }
    listCache.current = next;
    return next;
  }, [reactions]);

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
  useEffect(() => {
    if (menuOpen && !target) setMenuOpen(false);
  }, [menuOpen, target]);

  // One IntersectionObserver for read receipts: a received message counts once half of it shows.
  const receipt = useRef(onReadReceipt);
  receipt.current = onReadReceipt;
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

  return (
    <>
      <ol className="msg-list" ref={listRef}>
        {hiddenCount > 0 && (
          <li className="meta date-sep">
            {hiddenCount === 1 ? "1 earlier message can't be shown in this tab." : `${hiddenCount} earlier messages can't be shown in this tab.`}
          </li>
        )}
        {rows.map((r, i) => (
          // Keyed by cmid first: the ack gives our message a new id, and a remount would make
          // the log announce it twice.
          <React.Fragment key={messageKey(r.msg)}>
            {i === joinedIndex && joinedRow}
            {r.date && (
              <li className="date-sep meta">
                {r.date}
              </li>
            )}
            <MessageBubble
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
            />
          </React.Fragment>
        ))}
        {joinedIndex === rows.length && joinedRow}
      </ol>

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
      </Menu>
    </>
  );
}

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
