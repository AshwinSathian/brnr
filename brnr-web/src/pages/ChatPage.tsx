import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Navigate, useLocation, useNavigate } from "react-router-dom";
import { Shield, Flame, Ban, ArrowDown, ArrowLeft } from "lucide-react";
import { formatSafetyCode, safetyCodeFromGroups } from "../crypto/safetyCode";
import type { ReportCategory } from "@brnr/contracts";
import type { ReportPreviewItem } from "../chat/session";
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
  const [wipeConfirmOpen, setWipeConfirmOpen] = useState(false);
  const [wipeStep, setWipeStep] = useState(0);
  /** True while waiting for the server to confirm a wipe (up to 8 s). */
  const [wiping, setWiping] = useState(false);
  const [reportModalOpen, setReportModalOpen] = useState(false);
  /** Set when reporting one message; null when reporting the chat. */
  const [reportMessageId, setReportMessageId] = useState<string | null>(null);
  const [blockConfirmOpen, setBlockConfirmOpen] = useState(false);
  const [blockStep, setBlockStep] = useState(0);
  const [blocking, setBlocking] = useState(false);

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
        } else if (n.kind === "rate_limited")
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

  const handlePanicWipe = useCallback(() => {
    setWipeStep(0);
    setWipeConfirmOpen(true);
  }, []);

  const confirmWipe = useCallback(() => {
    if (wiping) return;
    if (wipeStep === 0) {
      showToast({
        message: "Tap again to wipe it for both of you",
        kind: "info",
      });
      setWipeStep(1);
      return;
    }
    // The dialog stays open, showing progress, until the server answers.
    setWiping(true);
    void panicWipe().then((ok) => {
      setWiping(false);
      setWipeConfirmOpen(false);
      setWipeStep(0);
      if (!ok) {
        showToast({
          message: "Couldn't wipe the chat. Check your connection, then try again.",
          kind: "error",
          duration: 6000,
        });
      }
    });
  }, [wipeStep, wiping, panicWipe, showToast]);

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

  const handleBlock = useCallback(() => {
    setBlockStep(0);
    setBlockConfirmOpen(true);
  }, []);

  const confirmBlock = useCallback(() => {
    if (blockStep === 0) {
      showToast({ message: "Tap again to block this chat", kind: "info" });
      setBlockStep(1);
      return;
    }
    setBlocking(true);
    blockCurrentChat()
      .catch(() => {
        showToast({
          message: "Couldn't block this chat. Try again.",
          kind: "error",
        });
      })
      .finally(() => {
        setBlocking(false);
        setBlockConfirmOpen(false);
        setBlockStep(0);
      });
  }, [blockStep, blockCurrentChat, showToast]);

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
  const { hiddenCount, rest } = useMemo(() => splitUnreadable(state.messages), [state.messages]);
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
            onPanicWipe={handlePanicWipe}
            onOpenSettings={() => setSettingsOpen(true)}
            onShowSafety={() => setSafetyOpen(true)}
            onReport={handleReport}
            onBlock={handleBlock}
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
                      onDelete={deleteMessage}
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

      <Dialog
        open={wipeConfirmOpen}
        onClose={() => {
          if (wiping) return; // stays open until the server answers
          setWipeConfirmOpen(false);
          setWipeStep(0);
        }}
        title="Wipe this chat for both of you?"
        returnFocus={menuTriggerRef}
        hideClose={wiping}
      >
        <div className="dialog-body">
          <p className="body-text">Every message is deleted from both devices and from our server.</p>
          <p className="error-text">You can't undo this.</p>
        </div>
        <div className="dialog-actions">
          <Button variant="secondary" block data-autofocus disabled={wiping} onClick={() => { setWipeConfirmOpen(false); setWipeStep(0); }}>
            Cancel
          </Button>
          <Button variant="danger" block icon={<Flame size={16} />} onClick={confirmWipe} loading={wiping}>
            {wiping ? "Wiping…" : wipeStep === 0 ? "Wipe chat" : "Yes, wipe it for both"}
          </Button>
        </div>
      </Dialog>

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
        open={blockConfirmOpen}
        onClose={() => { setBlockConfirmOpen(false); setBlockStep(0); }}
        title="Block this chat?"
        returnFocus={menuTriggerRef}
      >
        <div className="dialog-body">
          <p className="body-text">
            This closes the chat and disconnects you both. Messages already sent burn on their usual
            timer, and this browser won't open the code again.
          </p>
          <p className="error-text">You can't undo this.</p>
        </div>
        <div className="dialog-actions">
          <Button variant="secondary" block data-autofocus onClick={() => { setBlockConfirmOpen(false); setBlockStep(0); }}>
            Cancel
          </Button>
          <Button variant="danger" block icon={<Ban size={16} />} loading={blocking} onClick={confirmBlock}>
            {blockStep === 0 ? "Block chat" : "Yes, block it"}
          </Button>
        </div>
      </Dialog>

      <Dialog open={safetyOpen} onClose={() => setSafetyOpen(false)} title="Safety number" returnFocus={menuTriggerRef}>
        <div className="dialog-body">
          <div className="info-block">
            <Shield size={20} aria-hidden="true" />
            <div>
              <p className="toggle-label">End-to-end encrypted</p>
              <p className="body-text">Only you and your contact can read these messages.</p>
            </div>
          </div>
          <p className="body-text">
            {state.peerSafetyGroups
              ? "Compare these digits with your contact over a call or in person. If they match, nobody is sitting in the middle."
              : "Your safety number appears once your keys are exchanged, a few seconds after your contact joins."}
          </p>
          {state.peerSafetyGroups && (
            <div className="info-block info-block-col">
              <p className="mono safety-digits">
                {formatSafetyCode(safetyCodeFromGroups(state.peerSafetyGroups))}
              </p>
            </div>
          )}
        </div>
      </Dialog>
    </>
  );
}
