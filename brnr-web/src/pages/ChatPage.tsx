import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Navigate, useLocation, useNavigate } from "react-router-dom";
import { Flame, Ban, ArrowDown, ArrowLeft, LogOut } from "lucide-react";
import { SafetyNumberDialog } from "../components/chat/SafetyNumberDialog";
import { endsAtLabel } from "../lib/ttlCopy";
import type { ReportCategory } from "@brnr/contracts";
import { UNDO_DELETE_MS, type ReportPreviewItem } from "../chat/session";
import { hasQueue, messageKey, reactionsFor, roomPhase, tabTitle, type ChatMessage, type ChatState, type RoomPhase } from "../chat/state";
import { useChatSession } from "../chat/useChatSession";
import { splitUnreadable } from "../lib/messageMerge";
import { currentChatId } from "../lib/openChat";
import { chatLink } from "../lib/chatCode";
import { copyText, shareLink } from "../lib/share";
import { alertJoined, askToNotify, clearJoinAlert, initialNotifyState, type NotifyState } from "../lib/joinAlert";
import { CodeCard } from "../components/chat/CodeCard";
import { JoinedRow, joinedText } from "../components/chat/JoinedRow";
import { ChatRefusal } from "./ChatRefusal";
import { MessageBubble } from "../components/chat/MessageBubble";
import { ChatHeader } from "../components/chat/ChatHeader";
import { Composer } from "../components/chat/Composer";
import { TypingIndicator } from "../components/chat/TypingIndicator";
import { EmptyState } from "../components/chat/EmptyState";
import { ConnectivityBanner } from "../components/chat/ConnectivityBanner";
import { ReportModal } from "../components/ReportModal";
import { Dialog } from "../components/ui/Dialog";
import { Button } from "../components/ui/Button";
import { SettingsDrawer } from "../components/settings/SettingsDrawer";
import { ToastContainer, useToast } from "../components/ui/Toast";
import { usePreferences } from "../hooks/usePreferences";

// ── Message grouping ────────────────────────────────────────────────────────

const GROUP_GAP_MS = 2 * 60 * 1000; // 2 min = same visual group

type RenderableMsg = {
  msg: ChatMessage;
  mine: boolean;
  isFirst: boolean;
  isLast: boolean;
  showTime: boolean;
  showDate?: string;
};

function isSameDay(a: Date, b: Date): boolean {
  return (
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate()
  );
}

function formatDateLabel(d: Date): string {
  const today = new Date();
  const yesterday = new Date(today);
  yesterday.setDate(yesterday.getDate() - 1);
  if (isSameDay(d, today)) return "Today";
  if (isSameDay(d, yesterday)) return "Yesterday";
  return d.toLocaleDateString([], { weekday: "long", month: "long", day: "numeric" });
}

function buildRenderList(messages: ChatMessage[], myDeviceId: string): RenderableMsg[] {
  return messages.map((msg, i) => {
    const mine = msg.senderDeviceId === myDeviceId;
    const prev = messages[i - 1];
    const next = messages[i + 1];

    const tMs = new Date(msg.createdAt).getTime();
    const prevSame = !!prev && prev.senderDeviceId === msg.senderDeviceId &&
      tMs - new Date(prev.createdAt).getTime() < GROUP_GAP_MS;
    const nextSame = !!next && next.senderDeviceId === msg.senderDeviceId &&
      new Date(next.createdAt).getTime() - tMs < GROUP_GAP_MS;

    const isFirst = !prevSame;
    const isLast  = !nextSame;

    const showDate =
      i === 0 || !isSameDay(new Date(msg.createdAt), new Date(messages[i - 1].createdAt))
        ? formatDateLabel(new Date(msg.createdAt))
        : undefined;

    return { msg, mine, isFirst, isLast, showTime: isLast, showDate };
  });
}

function DateSeparator({ label }: { label: string }): React.ReactElement {
  return <div className="date-sep meta">{label}</div>;
}

/**
 * What the status region says (L3): the joined moment once, then the contact's comings and
 * goings. Our own reconnects are the connectivity banner's (Phase 5).
 */
function useRoomAnnouncement(phase: RoomPhase, joined: ChatState["joined"]): string {
  const [text, setText] = useState("");
  const prev = useRef({ phase, joined });
  useEffect(() => {
    const p = prev.current;
    prev.current = { phase, joined };
    if (joined && !p.joined) setText(joinedText(joined));
    else if (phase !== p.phase) {
      if (phase === "contactAway") setText("Your contact stepped away.");
      else if (phase === "contactLeft") setText("Your contact left this chat.");
      else if (phase === "paired" && p.phase === "contactAway") setText("Your contact is back.");
    }
  }, [phase, joined]);
  return text;
}

/** The contact's messages that arrived while this tab was hidden, for the title (L3). */
function useHiddenUnread(messages: ChatMessage[], selfId: string): number {
  const theirs = messages.filter((m) => m.senderDeviceId !== selfId);
  const theirsRef = useRef(theirs);
  theirsRef.current = theirs;
  /** Their message ids already on screen when the tab went out of sight. */
  const [base, setBase] = useState<ReadonlySet<string> | null>(null);
  useEffect(() => {
    const on = () => {
      if (document.visibilityState === "hidden") setBase(new Set(theirsRef.current.map((m) => m.messageId)));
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
    burnMessage,
    getReportableMessages,
    sendReport,
    blockCurrentChat,
    setNickname,
  } = session;

  const [settingsOpen, setSettingsOpen] = useState(false);
  const [safetyOpen, setSafetyOpen] = useState(false);
  /** The one destructive dialog open, if any: each flow has exactly one confirm (CQ-16, D12). */
  const [confirm, setConfirm] = useState<"wipe" | "clear" | "block" | "leave" | null>(null);
  /** Waiting for the server to answer the confirmed action; the dialog stays open meanwhile. */
  const [busy, setBusy] = useState(false);
  const [reportModalOpen, setReportModalOpen] = useState(false);
  /** Set when reporting one message; null when reporting the chat. */
  const [reportMessageId, setReportMessageId] = useState<string | null>(null);

  const menuTriggerRef = useRef<HTMLButtonElement>(null);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const [isNearBottom, setIsNearBottom] = useState(true);
  const [jumpVisible, setJumpVisible] = useState(false);

  // Auto-scroll to bottom on new messages if near bottom
  useEffect(() => {
    if (isNearBottom) {
      messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
    } else {
      setJumpVisible(true);
    }
  }, [state.messages.length, isNearBottom]);

  const handleScroll = useCallback(() => {
    const el = listRef.current;
    if (!el) return;
    const nearBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 120;
    setIsNearBottom(nearBottom);
    if (nearBottom) setJumpVisible(false);
  }, []);

  const [notify, setNotify] = useState<NotifyState>(initialNotifyState);
  const notifyRef = useRef(notify);
  notifyRef.current = notify;

  // One-off notices from the session are events, not state (CQ-9). The join itself is a log
  // row (L3, UX-24); a hidden tab that opted in also gets a notification (O6).
  useEffect(
    () =>
      session.onNotice((n) => {
        if (n.kind === "peer_joined") {
          if (notifyRef.current === "on") void alertJoined();
        } else if (n.kind === "delete_queued")
          showToast({ message: "Deleted here. It goes for your contact when you're back online.", kind: "info", duration: 6000 });
        else if (n.kind === "rate_limited")
          showToast({ message: "You're sending too fast. Wait a moment, then try again.", kind: "error", duration: 5000 });
        else
          showToast({ message: "Can't reach BRNR. Check your connection, then tap Try again.", kind: "error", duration: 6000 });
      }),
    [session, showToast],
  );

  // D8: Visual viewport resize handler for mobile keyboard cover fix
  useEffect(() => {
    const vv = window.visualViewport;
    if (!vv) return;
    const handler = () => {
      window.scrollTo(0, 0);
    };
    vv.addEventListener("resize", handler);
    return () => vv.removeEventListener("resize", handler);
  }, []);

  // D22: back goes to Start and keeps the seat. Queued messages live only in this page (D8),
  // so leaving with any asks first.
  const [queueWarnOpen, setQueueWarnOpen] = useState(false);
  const handleBack = useCallback(() => {
    if (hasQueue(state)) setQueueWarnOpen(true);
    else navigate("/");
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
    else if (confirm === "block")
      blockCurrentChat().then(() => done(true, ""), () => done(false, "Couldn't block this chat. Try again."));
    else
      void session.leaveChat().then((ok) => {
        done(ok, "Couldn't leave the chat. Check your connection, then try again.");
        if (ok) navigate("/", { replace: true });
      });
  }, [busy, confirm, session, panicWipe, blockCurrentChat, navigate, showToast]);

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

  const handleShare = useCallback(() => {
    void shareLink(chatLink(chatId, state.chatTtl)).then((r) => {
      if (r === "copied") showToast({ message: "Link copied", kind: "success" });
      else if (r === "failed") {
        // Neither Web Share nor the clipboard: select the code for a manual copy.
        const el = document.querySelector("[data-code]") ?? document.querySelector(".chat-header-code");
        if (el) window.getSelection()?.selectAllChildren(el);
        showToast({ message: "Couldn't copy. The code is selected: copy it by hand.", kind: "error" });
      }
    });
  }, [chatId, state.chatTtl, showToast]);

  const handleCopyCode = useCallback(() => {
    void copyText(chatId).then((r) =>
      showToast(r === "copied" ? { message: "Code copied", kind: "success" } : { message: "Couldn't copy the code.", kind: "error" }),
    );
  }, [chatId, showToast]);

  const handleNotify = useCallback(() => {
    void askToNotify().then(setNotify);
  }, []);

  const myDeviceId = state.selfId ?? "";
  const phase = roomPhase(state);
  /** Connected and no one has claimed the other seat yet. */
  const waiting = phase === "waiting";
  const unread = useHiddenUnread(state.messages, myDeviceId);
  const announcement = useRoomAnnouncement(phase, state.joined);
  const { hiddenCount, rest } = useMemo(
    () => splitUnreadable(state.held.size ? state.messages.filter((m) => !state.held.has(m.messageId)) : state.messages),
    [state.messages, state.held],
  );
  const renderList = useMemo(() => buildRenderList(rest, myDeviceId), [rest, myDeviceId]);
  /** The joined row goes right after the message that was last when they joined. */
  const joinedIndex = useMemo(() => {
    if (!state.joined) return -1;
    const after = state.joined.after;
    if (after === null) return 0;
    const i = renderList.findIndex((r) => messageKey(r.msg) === after);
    return i < 0 ? 0 : i + 1;
  }, [renderList, state.joined]);
  const joinedRow = state.joined && (
    <JoinedRow joined={state.joined} chatId={chatId} onCompare={() => setSafetyOpen(true)} />
  );

  if (state.outdated) {
    return (
      <main className="center-screen" aria-busy="true">
        <title>BRNR</title>
        <h1 className="ended-title">BRNR updated. Reloading…</h1>
      </main>
    );
  }

  if (state.refusal) {
    return (
      <>
      <title>{state.refusal.kind === "other_tab" || state.refusal.kind === "moved" ? "Chat · BRNR" : tabTitle("ended", 0)}</title>
      <ChatRefusal
        refusal={state.refusal}
        onStartNew={() => navigate("/", { replace: true })}
        onTakeOver={takeOver}
      />
      </>
    );
  }

  return (
    <>
      <title>{tabTitle(phase, unread)}</title>
      <div className="chat-page">
        {/* Centered chat column: fills the viewport, only messages scroll */}
        <main className="chat-column">
          <ChatHeader
            chatId={chatId}
            phase={phase}
            status={state.status}
            encrypted={!!state.peerSafetyGroups}
            onBack={handleBack}
            onShare={handleShare}
            onCopyCode={handleCopyCode}
            onPanicWipe={openWipe}
            onLeave={() => setConfirm("leave")}
            verified={state.verified}
            onOpenSettings={() => setSettingsOpen(true)}
            onShowSafety={() => setSafetyOpen(true)}
            onReport={handleReport}
            onBlock={() => setConfirm("block")}
            chatTtl={state.chatTtl}
            endsAt={state.chatEndsAt}
            peerNickname={state.peerNickname}
            menuTriggerRef={menuTriggerRef}
          />

          <ConnectivityBanner suspect={state.status === "error"} onRetry={retryConnection} />

          {/* Pinned until the other seat fills, through reconnects too (a QR mid-scan stays). */}
          {!state.peer && state.chatTtl !== null && (
            <CodeCard
              chatId={chatId}
              chatTtl={state.chatTtl}
              onShare={handleShare}
              onCopyCode={handleCopyCode}
              notify={notify}
              onNotify={handleNotify}
            />
          )}

          {/* The joined moment, for screen readers (L3). */}
          <p className="sr-only" role="status">{announcement}</p>

          {/* Messages: only this region scrolls */}
          <div ref={listRef} onScroll={handleScroll} className="chat-log">
            {state.messages.length === 0 ? (
              joinedRow ?? (!waiting && <EmptyState />)
            ) : (
              <>
                {hiddenCount > 0 && (
                  <p className="meta date-sep">
                    {hiddenCount === 1
                      ? "1 earlier message can't be shown in this tab."
                      : `${hiddenCount} earlier messages can't be shown in this tab.`}
                  </p>
                )}
                {renderList.map(({ msg, mine, isFirst, isLast, showTime, showDate }, i) => (
                  <React.Fragment key={msg.messageId}>
                    {i === joinedIndex && joinedRow}
                    {showDate && <DateSeparator label={showDate} />}
                    <MessageBubble
                      msg={msg}
                      mine={mine}
                      isFirst={isFirst}
                      isLast={isLast}
                      showTime={showTime}
                      peerSeenMessageId={state.peerSeenMessageId}
                      onDelete={handleDelete}
                      onRetry={retryMessage}
                      waitingForContact={waiting}
                      onBurn={burnMessage}
                      onReadReceipt={prefs.showReadReceipts ? sendReadReceipt : undefined}
                      showReadReceipts={prefs.showReadReceipts}
                      reactions={reactionsFor(state, msg.messageId)}
                      onReact={state.status === "connected" ? (emoji) => sendReaction(emoji, msg.messageId) : undefined}
                      onReport={handleReportMessage}
                      senderNickname={mine ? null : state.peerNickname}
                    />
                  </React.Fragment>
                ))}
                {joinedIndex === renderList.length && joinedRow}
                <TypingIndicator visible={state.isPeerTyping} />
                <div ref={messagesEndRef} />
              </>
            )}
          </div>

          {jumpVisible && (
            <button
              type="button"
              className="jump-btn"
              onClick={() => {
                messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
                setJumpVisible(false);
              }}
            >
              <ArrowDown size={14} aria-hidden="true" />
              New messages
            </button>
          )}

          <Composer
            onSend={(text, opts) => sendMessage(text, opts)}
            onTypingStart={typingStart}
            onTypingStop={typingStop}
            disabled={state.peer?.state === "left"}
            viewOnceDisabled={!state.peer || state.peer.state !== "active"}
            placeholder={
              state.peer?.state === "left"
                ? "Your contact left this chat"
                : waiting
                  ? "Write the first message…"
                  : undefined
            }
          />
        </main>
      </div>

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
          <Button variant="danger" block icon={<ArrowLeft size={16} className="icon-dir" />} onClick={() => navigate("/")}>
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
        title={confirm === "wipe" || confirm === "clear" ? "Wipe this chat?" : confirm === "block" ? "Block this chat?" : "Leave this chat?"}
        returnFocus={menuTriggerRef}
        hideClose={busy}
      >
        <div className="dialog-body">
          {confirm === "wipe" && (
            <p className="body-text">
              Deletes this chat from our server now, and from your contact's screen if their BRNR is open.
              Copies or screenshots they made stay. You can't undo this.
            </p>
          )}
          {confirm === "clear" && (
            <p className="body-text">
              Can't reach BRNR, so the server copy stays until it burns
              {state.chatEndsAt ? `, ${endsAtLabel(state.chatEndsAt)} at the latest` : ""}. You can clear this
              screen now and wipe the chat when you're back online.
            </p>
          )}
          {confirm === "block" && (
            <p className="body-text">
              Closes this chat for both of you. No one can rejoin with this link. Messages still burn on their timer.
            </p>
          )}
          {confirm === "leave" && (
            <p className="body-text">
              You can't come back to it after leaving.
              {state.peer?.state === "left"
                ? " Every message burns now."
                : state.chatTtl === "session" && state.peer
                  ? " It ends when your contact leaves too, or 10 minutes after they go."
                  : ""}
            </p>
          )}
        </div>
        <div className="dialog-actions">
          <Button variant="secondary" block data-autofocus disabled={busy} onClick={closeConfirm}>
            {confirm === "leave" ? "Stay" : "Cancel"}
          </Button>
          {confirm === "leave" ? (
            <Button variant="secondary" block icon={<LogOut size={16} />} loading={busy} onClick={runConfirm}>
              Leave chat
            </Button>
          ) : (
            <Button
              variant="danger"
              block
              icon={confirm === "block" ? <Ban size={16} /> : <Flame size={16} />}
              loading={busy}
              onClick={runConfirm}
            >
              {confirm === "block" ? "Block chat" : confirm === "wipe" ? (busy ? "Wiping…" : "Wipe chat") : "Clear this screen"}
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
