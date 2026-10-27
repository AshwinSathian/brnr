import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Navigate, useLocation, useNavigate } from "react-router-dom";
import { Shield, Flame, Ban, ArrowDown, ArrowLeft } from "lucide-react";
import { formatSafetyCode, safetyCodeFromGroups } from "../crypto/safetyCode";
import type { ReportCategory } from "@brnr/contracts";
import type { DecryptedMessage, ReportPreviewItem } from "../hooks/useChatSession";
import { splitUnreadable } from "../lib/messageMerge";
import { currentChatId } from "../lib/openChat";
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
import { useChatSession } from "../hooks/useChatSession";
import { usePreferences } from "../hooks/usePreferences";

// ── Message grouping ────────────────────────────────────────────────────────

const GROUP_GAP_MS = 2 * 60 * 1000; // 2 min = same visual group

type RenderableMsg = {
  msg: DecryptedMessage;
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

function buildRenderList(messages: DecryptedMessage[], myDeviceId: string): RenderableMsg[] {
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

// ────────────────────────────────────────────────────────────────────────────

// Error code → toast message map (P6)
const ERROR_TOASTS: Record<string, string> = {
  RATE_LIMITED: "You're sending too fast. Wait a moment, then try again.",
};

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

  const {
    state,
    sendMessage,
    retryMessage,
    sendReaction,
    deleteMessage,
    panicWipe,
    retryConnection,
    takeOver,
    typingStart,
    typingStop,
    sendReadReceipt,
    burnMessage,
    getReportableMessages,
    sendReport,
    blockCurrentChat,
    setNickname,
  } = useChatSession(chatId);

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

  // Participant joined toast
  useEffect(() => {
    if (!state.peerJoinedAt) return;
    showToast({ message: "Your contact joined", kind: "success" });
  }, [state.peerJoinedAt, showToast]);

  // P6: Error code toasts
  useEffect(() => {
    if (!state.lastErrorCode) return;
    const msg = ERROR_TOASTS[state.lastErrorCode];
    if (msg) showToast({ message: msg, kind: "error", duration: 5000 });
    else if (state.status === "error") {
      showToast({
        message: "Can't reach BRNR. Check your connection, then tap Try again.",
        kind: "error",
        duration: 6000,
      });
    }
  }, [state.lastErrorCode, state.status, showToast]);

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
    if (state.messages.some((m) => m.queued)) setQueueWarnOpen(true);
    else navigate("/");
  }, [navigate, state.messages]);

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

  const myDeviceId = state.selfId ?? "";
  /** Connected and no one has claimed the other seat yet. */
  const waiting = state.status === "connected" && !state.peer;
  const { hiddenCount, rest } = useMemo(() => splitUnreadable(state.messages), [state.messages]);
  const renderList = useMemo(() => buildRenderList(rest, myDeviceId), [rest, myDeviceId]);

  if (state.outdated) {
    return (
      <main className="center-screen" aria-busy="true">
        <h1 className="ended-title">BRNR updated. Reloading…</h1>
      </main>
    );
  }

  if (state.refusal) {
    return (
      <ChatRefusal
        refusal={state.refusal}
        onStartNew={() => navigate("/", { replace: true })}
        onTakeOver={takeOver}
      />
    );
  }

  return (
    <>
      <div className="chat-page">
        {/* Centered chat column — fills viewport, only messages scroll */}
        <div className="chat-column">
          <ChatHeader
            chatId={chatId}
            status={state.status}
            onLeave={handleBack}
            onPanicWipe={handlePanicWipe}
            onOpenSettings={() => setSettingsOpen(true)}
            onShowSafety={() => setSafetyOpen(true)}
            onReport={handleReport}
            onBlock={handleBlock}
            safetyGroups={state.peerSafetyGroups}
            chatTtl={state.chatTtl}
            peerNickname={state.peerNickname}
            menuTriggerRef={menuTriggerRef}
          />

          <ConnectivityBanner suspect={state.status === "error"} onRetry={retryConnection} />

          {/* Messages — only this region scrolls */}
          <div ref={listRef} onScroll={handleScroll} className="chat-log">
            {state.messages.length === 0 ? (
              <EmptyState chatId={chatId} waiting={waiting} />
            ) : (
              <>
                {hiddenCount > 0 && (
                  <p className="meta date-sep">
                    {hiddenCount === 1
                      ? "1 earlier message can't be shown in this tab."
                      : `${hiddenCount} earlier messages can't be shown in this tab.`}
                  </p>
                )}
                {renderList.map(({ msg, mine, isFirst, isLast, showTime, showDate }) => (
                  <React.Fragment key={msg.messageId}>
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
                      onBurn={(id) => burnMessage(id)}
                      onReadReceipt={prefs.showReadReceipts ? sendReadReceipt : undefined}
                      showReadReceipts={prefs.showReadReceipts}
                      reactions={state.reactions.get(msg.messageId) ?? []}
                      onReact={(emoji) => sendReaction(emoji, msg.messageId)}
                      onReport={handleReportMessage}
                      senderNickname={mine ? null : state.peerNickname}
                    />
                  </React.Fragment>
                ))}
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
                  ? "Write now. It sends to whoever joins with your link first."
                  : undefined
            }
          />
        </div>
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
          Your unsent messages are kept only on this page. If you go back now, they won't be sent.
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
              : "Your safety number appears once your contact joins and your keys are exchanged."}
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
