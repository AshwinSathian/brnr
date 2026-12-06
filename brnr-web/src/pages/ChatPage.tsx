import React, { useCallback, useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Navigate, useLocation, useNavigate } from "react-router-dom";
import { Flame, ArrowDown, ArrowLeft, KeyRound, LogOut } from "lucide-react";
import { SafetyNumberDialog } from "../components/chat/SafetyNumberDialog";
import { endsAtLabel } from "../lib/ttlCopy";
import type { ReportCategory } from "@brnr/contracts";
import { UNDO_DELETE_MS, type ReportPreviewItem } from "../chat/session";
import { connectionNote, countdownLabel, countdownNote, hasQueue, isEncrypted, messageKey, roomPhase, tabTitle, type ChatMessage, type ChatState, type RoomPhase } from "../chat/state";
import { useChatSession } from "../chat/useChatSession";
import { splitUnreadable } from "../lib/messageMerge";
import { currentChatId } from "../lib/openChat";
import { DOUBLE_ESC_MS, quickExit } from "../lib/quickExit";
import { coarsePointer } from "../lib/pointer";
import { chatLink } from "../lib/chatCode";
import { copyText, shareLink } from "../lib/share";
import { alertJoined, askToNotify, clearJoinAlert, initialNotifyState, type NotifyState } from "../lib/joinAlert";
import { CodeCard } from "../components/chat/CodeCard";
import { JoinedRow, LogEventRow } from "../components/chat/JoinedRow";
import { ChatRefusal } from "./ChatRefusal";
import { BurnExplainer, ChatHeader } from "../components/chat/ChatHeader";
import { ChatRail } from "../components/chat/ChatRail";
import { chipWords } from "../components/chat/chipWords";
import { Composer } from "../components/chat/Composer";
import { TypingIndicator } from "../components/chat/TypingIndicator";
import { CHAT_BURN_MS, MessageActionBar, MessageList, type LogInsert } from "../components/chat/MessageList";
import { EmptyState } from "../components/chat/EmptyState";
import { ConnectivityBanner } from "../components/chat/ConnectivityBanner";
import { useConnectivity } from "../hooks/useConnectivity";
import { ReportModal } from "../components/ReportModal";
import { Dialog } from "../components/ui/Dialog";
import { Button } from "../components/ui/Button";
import { SettingsDrawer } from "../components/settings/SettingsDrawer";
import { ToastContainer, useToast } from "../components/ui/Toast";
import { usePreferences } from "../hooks/usePreferences";
import { useKnock } from "../lib/useKnock";

/**
 * What the status region says (L3): the contact's comings and goings. The joined moment is in
 * the log, which announces it; our own reconnects have their own region (A11Y-6).
 */
function useRoomAnnouncement(phase: RoomPhase): string {
  const [text, setText] = useState("");
  // Follows the phase while rendering, so the words change in the same commit.
  const [prevPhase, setPrevPhase] = useState(phase);
  // The joined row is in the log, which announces it; this region has the comings and goings.
  if (phase !== prevPhase) {
    setPrevPhase(phase);
    if (phase === "contactAway") setText("They stepped away.");
    // They left: the log's own line says it.
    else if (phase === "paired" && prevPhase === "contactAway") setText("They're back.");
  }
  return text;
}

/**
 * The header's phase, settled: away and reconnecting show only after a second, so a blip
 * (a tab switch, a dropped packet) doesn't flash in the header. Everything else is at once.
 */
function useSettledPhase(phase: RoomPhase): RoomPhase {
  const blip = phase === "contactAway" || phase === "reconnecting";
  const [shown, setShown] = useState(phase);
  if (!blip && shown !== phase) setShown(phase);
  useEffect(() => {
    if (!blip) return;
    const t = setTimeout(() => setShown(phase), 1000);
    return () => clearTimeout(t);
  }, [phase, blip]);
  return blip ? shown : phase;
}

/** The connection status region's words: transitions only (A11Y-6). */
function useConnectionNote(offline: boolean, status: ChatState["status"]): string {
  const [note, setNote] = useState("");
  const prev = useRef({ offline, status, everConnected: false });
  useEffect(() => {
    const p = prev.current;
    const next = { offline, status, everConnected: p.everConnected || p.status === "connected" };
    const n = connectionNote(p, next);
    if (n) {
      // Clear first, so the same words twice in a row are announced twice.
      setNote("");
      requestAnimationFrame(() => setNote(n));
    }
    prev.current = { ...next, everConnected: next.everConnected || status === "connected" };
  }, [offline, status]);
  return note;
}

/**
 * The server's clock, read once a minute (L7): one interval for every bubble's burn step and
 * the header countdown, re-read when the connection (and so the skew) is back.
 */
function useServerMinute(serverNow: () => number, status: ChatState["status"]): number {
  const [now, setNow] = useState(serverNow);
  useEffect(() => {
    const read = () => setNow(serverNow());
    read();
    const t = setInterval(read, 60_000);
    // Back to the tab: the clock may have moved more than a minute.
    const onVisible = () => document.visibilityState === "visible" && read();
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      clearInterval(t);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [serverNow, status]);
  return now;
}

/** The countdown's marks for the status region: 1 hour, 10 minutes, 1 minute (never each tick). */
function useCountdownNote(left: number | null): string {
  const [note, setNote] = useState("");
  const prev = useRef<number | null>(null);
  useEffect(() => {
    if (left === null) return;
    const n = countdownNote(prev.current, left);
    if (n) setNote(n);
    prev.current = left;
  }, [left]);
  return note;
}

function useDelayedRefusal(refusal: ChatState["refusal"], hadMessages: boolean): ChatState["refusal"] {
  // Only a chat whose messages went with the end has ghosts to burn; a rejoin refused as
  // ended keeps its rows in state, so it shows at once (no plaintext lingers for the delay).
  // Whether there were messages before the refusal came.
  const [had, setHad] = useState(hadMessages);
  if (!refusal && had !== hadMessages) setHad(hadMessages);
  // A chat that ended (wiped, blocked, timed out, left) burns on screen first; a refusal that
  // never had a chat on screen (identity, another tab, not found) shows in the same commit.
  const delay = refusal?.kind === "ended" && had && !hadMessages;
  const [shown, setShown] = useState<ChatState["refusal"]>(null);
  useEffect(() => {
    if (!delay) return;
    const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    const t = setTimeout(() => setShown(refusal), reduce ? 120 : CHAT_BURN_MS);
    return () => clearTimeout(t);
  }, [delay, refusal]);
  return delay ? (shown === refusal ? shown : null) : refusal;
}

/** Clearing the screen burns the whole log for the chat's burn moment. */
function useClearBurn(): [boolean, () => void] {
  const [clearing, setClearing] = useState(false);
  useEffect(() => {
    if (!clearing) return;
    const t = setTimeout(() => setClearing(false), CHAT_BURN_MS);
    return () => clearTimeout(t);
  }, [clearing]);
  return [clearing, useCallback(() => setClearing(true), [])];
}

/** The contact's messages that arrived while this tab was hidden, for the title (L3). */
function useHiddenUnread(messages: ChatMessage[], selfId: string): number {
  const theirs = messages.filter((m) => m.senderDeviceId !== selfId);
  const theirIds = useEffectEvent(() => new Set(theirs.map((m) => m.messageId)));
  /** Their message ids already on screen when the tab went out of sight. */
  const [base, setBase] = useState<ReadonlySet<string> | null>(null);
  useEffect(() => {
    const on = () => {
      if (document.visibilityState === "hidden") setBase(theirIds());
      else {
        setBase(null);
        clearJoinAlert();
      }
    };
    document.addEventListener("visibilitychange", on);
    return () => {
      document.removeEventListener("visibilitychange", on);
      clearJoinAlert(); // left the chat page, or the chat ended
    };
  }, []);
  return base === null ? 0 : theirs.filter((m) => !base.has(m.messageId)).length;
}

/** Within this many pixels of the newest line, the log counts as pinned to it. */
const PIN_SLACK_PX = 48;
/** Every chat ends 24 hours after it starts (D6): the fuse's full length. */
const DAY_MS = 24 * 3_600_000;

/**
 * Keeps the log on its newest line while the reader is there (UX overhaul S2): whatever
 * changes the log's size (a message, the typing line, the composer growing, the keyboard)
 * re-pins it, with no smooth scroll through history. A reader who scrolled up keeps their
 * place. Returns whether the reader is pinned, a scroll handler and a way back down.
 */
function useLogPin() {
  const log = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement | null>(null);
  // The log unmounts under a refusal (another tab) and comes back after Take over: a callback
  // ref puts the new element in state, so the observers below bind to it.
  const [contentEl, setContentEl] = useState<HTMLDivElement | null>(null);
  const bindContent = useCallback((el: HTMLDivElement | null) => {
    content.current = el;
    setContentEl(el);
  }, []);
  const pinned = useRef(true);
  const lastTop = useRef(0);
  const lastHeight = useRef(0);
  // Our own scroll anchoring (the log sets overflow-anchor: none; Safari before 18 has none, and
  // Chrome's drifted when a burning ghost left): the first message in view and its offset from
  // the log's top, so a message burning above the reader doesn't move them.
  const anchor = useRef<{ el: Element; at: number } | null>(null);
  const remember = useCallback(() => {
    const el = log.current;
    if (!el) return;
    const top = el.getBoundingClientRect().top;
    const first = [...el.querySelectorAll(".msg-list > li:not(.msg-burning)")].find((li) => li.getBoundingClientRect().bottom > top);
    anchor.current = first ? { el: first, at: first.getBoundingClientRect().top - top } : null;
  }, [log]);
  const pin = useCallback(() => {
    const el = log.current;
    if (!el) return;
    if (pinned.current) {
      el.scrollTop = el.scrollHeight;
      lastTop.current = el.scrollTop;
      lastHeight.current = el.scrollHeight;
      return;
    }
    const a = anchor.current;
    if (!a?.el.isConnected) return remember();
    const moved = a.el.getBoundingClientRect().top - el.getBoundingClientRect().top - a.at;
    if (Math.abs(moved) >= 1) {
      el.scrollTop += moved;
      lastTop.current = el.scrollTop; // ours, not the reader's: it doesn't unpin
    }
  }, [log, remember]);
  useLayoutEffect(() => {
    const el = log.current;
    const inner = contentEl;
    if (!el || !inner) return;
    pinned.current = true;
    pin();
    const ro = new ResizeObserver(pin);
    ro.observe(el);
    ro.observe(inner);
    // A reader reaching up unpins before the scroll lands, so a message arriving in the same
    // frame can't pull them back down.
    const up = (e: WheelEvent) => {
      if (e.deltaY < 0) pinned.current = false;
    };
    let touchY = 0;
    const touchStart = (e: TouchEvent) => (touchY = e.touches[0]?.clientY ?? 0);
    const touchMove = (e: TouchEvent) => {
      if ((e.touches[0]?.clientY ?? 0) > touchY) pinned.current = false;
    };
    el.addEventListener("wheel", up, { passive: true });
    el.addEventListener("touchstart", touchStart, { passive: true });
    el.addEventListener("touchmove", touchMove, { passive: true });
    return () => {
      ro.disconnect();
      el.removeEventListener("wheel", up);
      el.removeEventListener("touchstart", touchStart);
      el.removeEventListener("touchmove", touchMove);
    };
  }, [log, contentEl, pin]);
  // Only the reader moving up unpins: a scroll event can land after content grew under it,
  // when the gap looks large but nobody moved (Safari and Chrome both queue it a frame late).
  const onScroll = useCallback(() => {
    const el = log.current;
    if (!el) return;
    const near = el.scrollHeight - el.scrollTop - el.clientHeight < PIN_SLACK_PX;
    if (near) pinned.current = true;
    // Content shrinking clamps scrollTop down by up to the amount it shrank; only a fall past
    // that is the reader moving.
    else if (el.scrollTop < lastTop.current - 1 - Math.max(0, lastHeight.current - el.scrollHeight)) pinned.current = false;
    lastTop.current = el.scrollTop;
    lastHeight.current = el.scrollHeight;
    remember();
  }, [log, remember]);
  const toBottom = useCallback(
    (smooth: boolean) => {
      pinned.current = true;
      const el = log.current;
      if (!el) return;
      if (smooth && !window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
      else el.scrollTop = el.scrollHeight;
    },
    [log],
  );
  return { log, content: bindContent, pinned, onScroll, toBottom };
}

// ────────────────────────────────────────────────────────────────────────────


/** /chat: the code comes from history state or this tab's storage, never the URL (D5). */
export function ChatPage(): React.ReactElement {
  const location = useLocation();
  const chatId = currentChatId(location.state);
  if (!chatId) return <Navigate to="/" replace />;
  return <ChatRoom key={chatId} chatId={chatId} />;
}

function ChatRoom({ chatId }: { chatId: string }): React.ReactElement {
  const navigate = useNavigate();
  const {
    prefs,
    setTheme,
    setShowReadReceipts,
  } = usePreferences();

  const { toasts, show: showToast, dismiss: dismissToast } = useToast();

  const [state, session, takeOver] = useChatSession(chatId);
  // The composer turns off when the chat can't connect; if the field had focus, the banner that
  // says why takes it, so a keyboard user isn't dropped onto <body>.
  const stuckBanner = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const at = document.activeElement;
    if (state.stuck && (!at || at === document.body || at.classList.contains("composer-input"))) stuckBanner.current?.focus();
  }, [state.stuck]);
  const {
    sendMessage,
    retryMessage,
    sendReaction,
    deleteMessage,
    panicWipe,
    retryConnection,
    typingStart,
    typingStop,
    sendReadReceipt,
    getReportableMessages,
    sendReport,
    setNickname,
  } = session;

  const [settingsOpen, setSettingsOpen] = useState(false);
  const [safetyOpen, setSafetyOpen] = useState(false);
  const [explainerOpen, setExplainerOpen] = useState(false);
  /** The one destructive dialog open, if any: each flow has exactly one confirm (CQ-16, D12). */
  const [confirm, setConfirm] = useState<"wipe" | "clear" | "leave" | null>(null);
  /** We left: the ended screen says so, with the way to a new chat. */
  const [youLeft, setYouLeft] = useState(false);
  /** Waiting for the server to answer the confirmed action; the dialog stays open meanwhile. */
  const [busy, setBusy] = useState(false);
  const [clearing, burnLog] = useClearBurn();
  const [reportModalOpen, setReportModalOpen] = useState(false);
  /** Set when reporting one message; null when reporting the chat. */
  const [reportMessageId, setReportMessageId] = useState<string | null>(null);

  const menuTriggerRef = useRef<HTMLButtonElement>(null);
  const { log: listRef, content: contentRef, pinned, onScroll: onLogScroll, toBottom } = useLogPin();
  // Live once the first sync has painted: messages from then on enter moving; history doesn't.
  const [live, setLive] = useState(false);
  useEffect(() => {
    if (live || state.status !== "connected") return;
    const id = requestAnimationFrame(() => setLive(true));
    return () => cancelAnimationFrame(id);
  }, [live, state.status]);
  const [jumpVisible, setJumpVisible] = useState(false);

  // A message arriving while the reader is up the log raises the pill.
  const messageCount = state.messages.length;
  const seenCount = useRef(messageCount);
  useEffect(() => {
    if (messageCount > seenCount.current && !pinned.current) setJumpVisible(true);
    seenCount.current = messageCount;
  }, [messageCount, pinned]);

  const handleScroll = useCallback(() => {
    onLogScroll();
    const el = listRef.current;
    if (!el) return;
    // Seen once the newest item's top is on screen, not only at the very bottom (ZUX-2).
    const newest = el.querySelector(".msg-list")?.lastElementChild;
    if (pinned.current || (newest && newest.getBoundingClientRect().top < el.getBoundingClientRect().bottom)) setJumpVisible(false);
  }, [onLogScroll, listRef, pinned]);

  const [notify, setNotify] = useState<NotifyState>(initialNotifyState);
  const notifyOn = useEffectEvent(() => notify === "on");

  // One-off notices from the session are events, not state (CQ-9). The join itself is a log
  // row (L3, UX-24); a hidden tab that opted in also gets a notification (O6).
  useEffect(
    () =>
      session.onNotice((n) => {
        if (n.kind === "peer_joined") {
          if (notifyOn()) void alertJoined();
        } else if (n.kind === "delete_queued")
          showToast({ message: "Deleted here. It goes for them when you're back online.", kind: "info", duration: 6000 });
        else if (n.kind === "rate_limited")
          showToast({ message: "You're sending too fast. Wait a moment, then try again.", kind: "error", duration: 5000 });
        else if (n.kind === "chat_full")
          showToast({ message: "This chat is full, so this message wasn't sent. Delete some messages or start a new chat.", kind: "error", duration: 6000 });
        else if (n.kind === "busy")
          showToast({ message: "BRNR is busy right now, so this message wasn't sent. Try again later.", kind: "error", duration: 6000 });
        else
          showToast({ message: "Can't reach BRNR. Check your connection, then tap Try again.", kind: "error", duration: 6000 });
      }),
    [session, showToast],
  );

  // The keyboard (UX-4, CQ-19): Chromium resizes the layout itself (interactive-widget in
  // index.html); iOS Safari doesn't, so the page takes the visual viewport's height.
  useEffect(() => {
    // The page is fixed to the visual viewport: its height, and on iOS its offset when the
    // keyboard scrolls the layout viewport, so the header never slides out of sight.
    const vv = window.visualViewport;
    if (!vv) return;
    const root = document.documentElement.style;
    const fit = () => {
      root.setProperty("--vvh", `${vv.height}px`);
      root.setProperty("--vvtop", `${vv.offsetTop}px`);
    };
    fit();
    vv.addEventListener("resize", fit);
    vv.addEventListener("scroll", fit);
    return () => {
      vv.removeEventListener("resize", fit);
      vv.removeEventListener("scroll", fit);
      root.removeProperty("--vvh");
      root.removeProperty("--vvtop");
    };
  }, []);

  // Quick exit (O6): Esc twice, with no dialog or menu open.
  useEffect(() => {
    let last = 0;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.repeat || e.isComposing || e.defaultPrevented) return;
      if (document.querySelector("dialog[open], [popover]:popover-open")) return;
      if (e.timeStamp - last < DOUBLE_ESC_MS) quickExit();
      last = e.timeStamp;
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // D22: back goes to Start and keeps the seat. Queued messages live only in this page (D8),
  // so leaving with any asks first.
  const [queueWarnOpen, setQueueWarnOpen] = useState(false);
  const handleBack = useCallback(() => {
    // replace: a tab never keeps more than one chat entry in its history (quick exit, SEC-7).
    if (hasQueue(state)) setQueueWarnOpen(true);
    else void navigate("/", { replace: true });
  }, [navigate, state]);

  const online = state.status === "connected";
  /** The wipe dialog's mode is fixed when it opens: the button never changes meaning under a finger. */
  const openWipe = useCallback(() => setConfirm(online ? "wipe" : "clear"), [online]);
  const closeConfirm = useCallback(() => {
    if (!busy) setConfirm(null);
  }, [busy]);
  const runConfirm = useCallback(() => {
    if (busy || !confirm) return;
    if (confirm === "clear") {
      // D11: no server wipe offline; clear what this screen holds, keep the seat.
      session.clearScreen();
      burnLog();
      setConfirm(null);
      showToast({ message: "Cleared from this screen. Wipe again when you're back online.", kind: "info" });
      return;
    }
    setBusy(true);
    const done = (ok: boolean, failure: string) => {
      setBusy(false);
      setConfirm(null);
      if (!ok) showToast({ message: failure, kind: "error", duration: 6000 });
    };
    if (confirm === "wipe") void panicWipe().then((ok) => done(ok, "Couldn't wipe the chat. Check your connection, then try again."));
    else
      void session.leaveChat().then((ok) => {
        done(ok, "Couldn't leave the chat. Check your connection, then try again.");
        if (ok) setYouLeft(true);
      });
  }, [busy, confirm, session, panicWipe, showToast, burnLog]);

  const composerFocus = () => document.querySelector<HTMLElement>('[aria-label="Message input"]')?.focus();

  /** Delete for both waits 5 s behind Undo (O6, UX-6); an unsent one just goes. */
  const handleDelete = useCallback(
    (messageId: string) => {
      if (session.getSnapshot().held.has(messageId)) return; // already waiting: one Undo
      deleteMessage(messageId);
      if (!session.getSnapshot().held.has(messageId)) return;
      showToast({
        message: "Message deleted",
        kind: "info",
        duration: UNDO_DELETE_MS,
        action: {
          label: "Undo",
          onClick: () => {
            if (!session.undoDelete(messageId)) showToast({ message: "Too late to undo: it's deleted for both.", kind: "info" });
            composerFocus();
          },
        },
      });
      // The bubble that had focus is gone: Undo is the next useful place (keyboard, screen readers).
      requestAnimationFrame(() => [...document.querySelectorAll<HTMLElement>(".toast-action")].at(-1)?.focus());
      // Before the toast goes, so focus never falls to <body>.
      setTimeout(() => {
        if (document.activeElement?.closest(".toasts")) composerFocus();
      }, UNDO_DELETE_MS - 50);
    },
    [deleteMessage, session, showToast],
  );

  const handleReport = useCallback(() => {
    setReportMessageId(null);
    setReportModalOpen(true);
  }, []);

  const handleReportMessage = useCallback((messageId: string) => {
    setReportMessageId(messageId);
    setReportModalOpen(true);
  }, []);

  const handleReportSubmit = useCallback(
    async (category: ReportCategory, messages: ReportPreviewItem[], note?: string) => {
      const res = await sendReport(category, messages, note);
      showToast({
        message: "Report sent. Thanks for flagging it.",
        kind: "success",
        duration: 4000,
      });
      return res;
    },
    [sendReport, showToast],
  );

  // The link carries the invite, so it exists only once the server holds our bundle (SPEC §16 item 4).
  const inviteLink = state.invite ? chatLink(chatId, state.chatTtl, state.invite) : null;
  // A chat started from someone's contact link tells them once the invite exists (docs/plans/drops).
  useKnock(chatId, state.invite, state.chatTtl, showToast);

  const handleShare = useCallback(() => {
    if (!inviteLink) return;
    void shareLink(inviteLink).then((r) => {
      if (r === "copied") showToast({ message: "Link copied", kind: "success" });
      else if (r === "failed") showToast({ message: "Couldn't share or copy the link. Show the QR code instead.", kind: "error" });
    });
  }, [inviteLink, showToast]);

  const handleCopyLink = useCallback(() => {
    if (!inviteLink) return;
    void copyText(inviteLink).then((r) =>
      showToast(r === "copied" ? { message: "Link copied", kind: "success" } : { message: "Couldn't copy the link.", kind: "error" }),
    );
  }, [inviteLink, showToast]);

  // Links only: the menu and the rail copy the link while there's one to share, never a bare code.
  const copyLink = inviteLink && !state.peer ? handleCopyLink : null;

  const handleNotify = useCallback(() => {
    void askToNotify().then(setNotify);
  }, []);

  const myDeviceId = state.selfId ?? "";
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const toggleSelect = useCallback((id: string) => setSelectedId((cur) => (cur === id ? null : id)), []);
  const selected = selectedId ? state.messages.find((m) => m.messageId === selectedId && !state.held.has(m.messageId)) : undefined;
  const messageActions = useMemo(
    () => ({
      onReact: state.status === "connected" ? sendReaction : null,
      onCopy: (text: string) =>
        void copyText(text).then((r) => showToast(r === "copied" ? { message: "Copied", kind: "success" } : { message: "Couldn't copy it.", kind: "error" })),
      onReport: handleReportMessage,
      onDelete: handleDelete,
    }),
    [state.status, sendReaction, showToast, handleReportMessage, handleDelete],
  );
  const phase = roomPhase(state);
  /** Connected and no one has claimed the other seat yet. */
  const waiting = phase === "waiting";
  const unread = useHiddenUnread(state.messages, myDeviceId);
  // One source for "can we talk to BRNR" across the header, the banner and the status region (A11Y-6).
  const suspect = state.status === "error";
  const conn = useConnectivity(suspect);
  const connNote = useConnectionNote(conn.state === "offline", state.status);
  const serverNow = useServerMinute(session.serverNow, state.status);
  const msLeft = state.chatEndsAt === null ? null : state.chatEndsAt - serverNow;
  const endNote = useCountdownNote(msLeft);
  const announcement = useRoomAnnouncement(phase);
  const headerPhase = useSettledPhase(phase);
  // An ended chat that had messages shows its burn moment first (L7): the log burns, then
  // the ended screen. Any other refusal shows at once.
  const shownRefusal = useDelayedRefusal(state.refusal, state.messages.length > 0);
  /** The whole log is burning: the ended screen waits on it, or the screen was just cleared. */
  const burningAll = clearing || (!!state.refusal && !shownRefusal);

  const { hiddenCount, rest } = useMemo(
    () => splitUnreadable(state.held.size ? state.messages.filter((m) => !state.held.has(m.messageId)) : state.messages),
    [state.messages, state.held],
  );
  const renderList = rest;
  const openSafety = useCallback(() => setSafetyOpen(true), []);
  // As the header's shield decides it: keys to compare, with someone still here.
  const canCompare = isEncrypted(state) && headerPhase !== "contactLeft";
  // The joined row and the events, each right after the message that was last when it
  // happened. The same elements while they don't change, so the memoised list holds (ZCQ-2).
  const inserts = useMemo(() => {
    const at = (after: string | null) => {
      if (after === null) return 0;
      const i = renderList.findIndex((m) => messageKey(m) === after);
      return i < 0 ? 0 : i + 1;
    };
    const out: LogInsert[] = [];
    if (state.joined) out.push({ key: "joined", index: at(state.joined.after), node: <JoinedRow joined={state.joined} chatId={chatId} canCompare={canCompare} onCompare={openSafety} /> });
    for (const e of state.events) out.push({ key: `event-${e.kind}-${e.at}`, index: at(e.after), node: <LogEventRow event={e} /> });
    return out;
  }, [renderList, state.joined, state.events, chatId, canCompare, openSafety]);
  // On 1 h and 4 h chats, messages burn long before the chat ends: the header says when the
  // next one goes (ZUX-3). On 24 h and session chats, the chat's end is what decides.
  const timed = state.chatTtl === "1h" || state.chatTtl === "4h";
  const nextBurnLeft = useMemo(() => {
    if (!timed) return null;
    let next = Infinity;
    for (const m of rest) {
      const at = m.expiresAt && !m.queued && !m.pending && !m.sendFailed ? Date.parse(m.expiresAt) : NaN;
      if (at < next) next = at;
    }
    return Number.isFinite(next) ? next - serverNow : null;
  }, [timed, rest, serverNow]);

  if (state.outdated) {
    return (
      <main className="center-screen" aria-busy="true">
        <title>BRNR</title>
        <h1 className="ended-title">BRNR updated. Reloading…</h1>
      </main>
    );
  }

  if (youLeft) {
    return (
      <>
        <title>{tabTitle("ended", 0)}</title>
        <ChatRefusal refusal={{ kind: "left" }} chatId={chatId} onStartNew={() => void navigate("/", { replace: true })} />
      </>
    );
  }

  if (shownRefusal) {
    const refusal = shownRefusal;
    return (
      <>
      <title>{refusal.kind === "other_tab" || refusal.kind === "moved" ? "Chat · BRNR" : tabTitle("ended", 0)}</title>
      <ChatRefusal
        refusal={refusal}
        chatId={chatId}
        onStartNew={
          // A lost chat can't continue here, so this browser forgets it on the way out. Nothing
          // reaches the server (the socket closed with the session); its seat ends with the chat.
          refusal.kind === "session_lost"
            ? () => void session.forgetLost().then(() => navigate("/", { replace: true }))
            : () => void navigate("/", { replace: true })
        }
        onTakeOver={takeOver}
      />
      </>
    );
  }

  const endsAt = state.chatEndsAt === null ? null : state.chatEndsAt - session.skewMs;
  return (
    <>
      <title>{tabTitle(phase, unread)}</title>
      <meta name="robots" content="noindex" />
      {/* data-stuck cools the fuse, as when they leave: this chat can't connect. */}
      <div className="chat-page" data-phase={phase} data-stuck={state.stuck || undefined}>
        {/* Centered chat column: fills the viewport, only messages scroll */}
        {/* Inert while the ended chat burns: nothing on it can be used any more. */}
        <main className="chat-column" inert={(!!state.refusal && !shownRefusal) || undefined}>
          <ChatHeader
            chatId={chatId}
            phase={headerPhase}
            status={state.status}
            offline={conn.state === "offline"}
            encrypted={isEncrypted(state)}
            stuck={state.stuck}
            onBack={handleBack}
            onShare={handleShare}
            canShare={!state.peer && !!inviteLink}
            onCopyLink={copyLink}
            onPanicWipe={openWipe}
            onLeave={() => setConfirm("leave")}
            onQuickExit={quickExit}
            verified={state.verified}
            onOpenSettings={() => setSettingsOpen(true)}
            onShowSafety={() => setSafetyOpen(true)}
            onReport={handleReport}
            chatTtl={state.chatTtl}
            endsAt={endsAt}
            endsIn={msLeft === null ? null : countdownLabel(msLeft)}
            nextBurnIn={nextBurnLeft === null ? null : countdownLabel(nextBurnLeft)}
            lifeLeft={msLeft === null ? null : msLeft / DAY_MS}
            peerNickname={state.peerNickname}
            menuTriggerRef={menuTriggerRef}
            onExplain={() => setExplainerOpen(true)}
          />

          <ConnectivityBanner suspect={suspect} {...conn} onRetry={retryConnection} />
          {/* They're here and the session never formed (a damaged link): said, not ended. */}
          <div role="status">
            {state.stuck && (
              <div className="banner banner-start" ref={stuckBanner} tabIndex={-1}>
                {/* The icon rides the text's first line, so it never sits alone on a phone. */}
                <p className="banner-line">
                  <KeyRound size={16} className="banner-icon" aria-hidden="true" />
                  <span>
                    {session.creator
                      ? "They joined, but the chat couldn't connect. Start a new chat and send them the new link."
                      : "Couldn't connect to them. Ask them to start a new chat and send you a new link."}
                  </span>
                </p>
                {/* Only the creator can make the new link both need, so only its notice has the button. */}
                {session.creator && (
                  <Button variant="secondary" onClick={() => void navigate("/", { replace: true })}>
                    Start a new chat
                  </Button>
                )}
              </div>
            )}
          </div>
          <p className="sr-only" role="status">{connNote}</p>
          <p className="sr-only" role="status">{endNote}</p>

          {/* Pinned until the other seat fills, through reconnects too (a QR mid-scan stays). */}
          {!state.peer && state.chatTtl !== null && (
            <CodeCard
              chatId={chatId}
              chatTtl={state.chatTtl}
              link={inviteLink}
              onShare={handleShare}
              onCopyLink={handleCopyLink}
              notify={notify}
              onNotify={handleNotify}
            />
          )}

          {/* The joined moment, for screen readers (L3). */}
          <p className="sr-only" role="status">{announcement}</p>

          {/* Messages: only this region scrolls. role=log announces additions only (A11Y-2). */}
          <div ref={listRef} onScroll={handleScroll} className="chat-log" role="log" aria-label="Messages" aria-relevant="additions" data-burning={burningAll || undefined} data-live={live || undefined}>
            <div ref={contentRef} className="chat-log-content">
            {/* Kept while an expired chat shows its burn moment, so its messages can burn. */}
            {state.messages.length === 0 && inserts.length === 0 && !(state.refusal && !shownRefusal) ? (
              !waiting && <EmptyState />
            ) : (
              <MessageList
                messages={rest}
                selfId={myDeviceId}
                hiddenCount={state.stuck ? 0 : hiddenCount}
                peerSeenMessageId={state.peerSeenMessageId}
                showReadReceipts={prefs.showReadReceipts}
                waiting={waiting}
                reactions={state.reactions}
                revealed={state.revealed}
                peerNickname={state.peerNickname}
                selectedId={selectedId}
                inserts={inserts}
                actions={messageActions}
                onRetry={retryMessage}
                onDeleteUnsent={deleteMessage}
                onReveal={session.revealViewOnce}
                onSelect={toggleSelect}
                onReadReceipt={prefs.showReadReceipts && online ? sendReadReceipt : null}
                serverNow={serverNow}
                skew={session.skewMs}
                sessionChat={state.chatTtl === "session"}
              />
            )}
            {/* After the newest message, where their reply will land; the words are below. */}
            {state.isPeerTyping && (
              <div className="msg msg-theirs msg-first typing-row" aria-hidden="true">
                <TypingIndicator />
              </div>
            )}
            </div>
          </div>

          {/* Outside the log, mounted always (A11Y-4): typing is said in an empty chat too. */}
          <p className="typing-status sr-only" role="status">
            {state.isPeerTyping ? "They're typing" : ""}
          </p>

          {/* Not while a message is selected: it would cover the action bar (ZUX-2). */}
          {/* Rides the top of the composer, however tall it grows. */}
          <div className="jump-anchor">
            {jumpVisible && !selected && (
              <button
                type="button"
                className="jump-btn"
                onClick={() => {
                  toBottom(true);
                  setJumpVisible(false);
                }}
              >
                <ArrowDown size={14} aria-hidden="true" />
                New messages
              </button>
            )}
          </div>

          {selected && (
            <MessageActionBar
              message={selected}
              mine={selected.senderDeviceId === myDeviceId}
              revealed={state.revealed.has(selected.messageId)}
              actions={messageActions}
              onDone={() => {
                setSelectedId(null);
                // Not on touch: focusing the field would pop the keyboard over the log (CQ-19).
                if (!coarsePointer()) document.querySelector<HTMLElement>('[aria-label="Message input"]')?.focus();
              }}
            />
          )}

          {state.peer?.state === "left" && !state.refusal ? (
            // They left: nothing can be sent. Say so where the composer was, with what to do next.
            <div className="left-bar" role="group" aria-label="They left">
              <p className="body-text">They left. Nothing more can be sent here.</p>
              <div className="left-bar-actions">
                <Button variant="danger" icon={<Flame size={16} />} onClick={openWipe}>
                  Wipe now
                </Button>
                <Button variant="secondary" onClick={() => void navigate("/", { replace: true })}>
                  Start a new chat
                </Button>
              </div>
            </div>
          ) : (
          <Composer
            onSend={(text, opts) => {
              // Your own message always takes you to it.
              toBottom(false);
              setJumpVisible(false);
              sendMessage(text, opts);
            }}
            onTypingStart={typingStart}
            onTypingStop={typingStop}
            disabled={state.peer?.state === "left" || !!state.refusal || state.stuck}
            viewOnceDisabled={!state.peer || state.peer.state !== "active"}
            placeholder={state.stuck ? "This chat can't connect" : waiting && state.messages.length === 0 ? "First message…" : undefined}
          />
          )}
        </main>
        <ChatRail
          chatId={chatId}
          chatTtl={state.chatTtl}
          ends={endsAt === null ? null : endsAtLabel(endsAt)}
          timer={msLeft === null ? null : chipWords(state.chatTtl, countdownLabel(msLeft), nextBurnLeft === null ? null : countdownLabel(nextBurnLeft))[0]}
          lifeLeft={msLeft === null ? null : msLeft / DAY_MS}
          encrypted={isEncrypted(state)}
          verified={state.verified}
          peerNickname={state.peerNickname}
          peerLeft={state.peer?.state === "left"}
          inert={!!state.refusal && !shownRefusal}
          onExplain={() => setExplainerOpen(true)}
          onShowSafety={() => setSafetyOpen(true)}
          onQuickExit={quickExit}
          onOpenSettings={() => setSettingsOpen(true)}
          onReport={handleReport}
          onLeave={() => setConfirm("leave")}
          onPanicWipe={openWipe}
        />
      </div>

      <BurnExplainer open={explainerOpen} onClose={() => setExplainerOpen(false)} chatTtl={state.chatTtl} endsAt={endsAt} />

      <ToastContainer toasts={toasts} onDismiss={dismissToast} />

      <SettingsDrawer
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        themeMode={prefs.themeMode}
        showReadReceipts={prefs.showReadReceipts}
        onThemeChange={setTheme}
        onReadReceiptsChange={setShowReadReceipts}
        returnFocus={menuTriggerRef}
        myNickname={state.myNickname}
        onSetNickname={setNickname}
      />

      <Dialog open={queueWarnOpen} onClose={() => setQueueWarnOpen(false)} title="Leave with unsent messages?">
        <p className="body-text">
          Your unsent messages are kept only on this page. If you go back now, they may not be sent.
        </p>
        <div className="dialog-actions">
          <Button variant="secondary" block data-autofocus onClick={() => setQueueWarnOpen(false)}>
            Stay
          </Button>
          <Button variant="danger" block icon={<ArrowLeft size={16} className="icon-dir" />} onClick={() => void navigate("/", { replace: true })}>
            Go back
          </Button>
        </div>
      </Dialog>

      <ReportModal
        open={reportModalOpen}
        onClose={() => setReportModalOpen(false)}
        returnFocus={reportMessageId === null ? menuTriggerRef : undefined}
        getReportableMessages={() => getReportableMessages(reportMessageId ?? undefined)}
        onSubmit={handleReportSubmit}
        singleMessage={reportMessageId !== null}
      />

      <Dialog
        open={confirm !== null}
        onClose={closeConfirm}
        title={confirm === "wipe" ? "Wipe this chat?" : confirm === "clear" ? "Clear this screen?" : "Leave this chat?"}
        returnFocus={menuTriggerRef}
        hideClose={busy}
      >
        <div className="dialog-body">
          {confirm === "wipe" && (
            // The whole effect, in one place (ZUX-5): wipe is also what blocking did.
            <p className="body-text">
              Deletes this chat's messages from our server now and closes it for both of you. No one can rejoin
              with this link. Copies or screenshots they made stay. You can't undo this.
            </p>
          )}
          {confirm === "clear" && (
            <p className="body-text">
              Can't reach BRNR, so the server copy stays until it burns
              {state.chatEndsAt ? `, ${endsAtLabel(state.chatEndsAt)} at the latest` : ""}. You can clear this
              screen now and wipe the chat when you're back online.
            </p>
          )}
          {confirm === "leave" && (
            <p className="body-text">
              You can't come back to it after leaving.
              {state.peer?.state === "left"
                ? " Every message burns now."
                : state.chatTtl === "session" && state.peer
                  ? " It ends when they leave too, or 10 minutes after they go."
                  : ""}
            </p>
          )}
        </div>
        <div className="dialog-actions">
          <Button variant="secondary" block data-autofocus disabled={busy} onClick={closeConfirm}>
            {confirm === "leave" ? "Stay" : "Cancel"}
          </Button>
          {confirm === "leave" ? (
            <Button variant="danger" block icon={<LogOut size={16} />} loading={busy} onClick={runConfirm}>
              Leave chat
            </Button>
          ) : (
            <Button variant="danger" block icon={<Flame size={16} />} loading={busy} onClick={runConfirm}>
              {confirm === "wipe" ? (busy ? "Wiping…" : "Wipe chat") : "Clear this screen"}
            </Button>
          )}
        </div>
      </Dialog>

      <SafetyNumberDialog
        open={safetyOpen}
        onClose={() => setSafetyOpen(false)}
        groups={state.peerSafetyGroups}
        verified={state.verified}
        onMarkVerified={session.markVerified}
        getQr={session.safetyQr}
        onScanned={session.verifyScan}
        returnFocus={menuTriggerRef}
      />
    </>
  );
}
