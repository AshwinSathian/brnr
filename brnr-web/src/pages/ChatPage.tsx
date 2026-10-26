import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { Shield, ShieldAlert, Info, Flame, Ban, ArrowDown } from "lucide-react";
import { formatSafetyCode, safetyCodeFromGroups } from "../crypto/safetyCode";
import type {
  ChatId,
  ChatTtlOption,
  ReportCategory,
  ReportedMessageDto,
} from "@brnr/contracts";
import type { DecryptedMessage } from "../hooks/useChatSession";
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
  CHAT_FULL: "This chat already has 2 people. Start a new one.",
  RATE_LIMITED: "You're sending too fast. Wait a moment, then try again.",
  UNAUTHENTICATED: "Your session timed out. Reload the page to keep going.",
  DEVICE_NOT_REGISTERED:
    "BRNR doesn't recognize this browser. Reload the page.",
  E2EE_NOT_READY:
    "Not sent. Waiting for your contact's keys so it can be encrypted.",
};

type Props = {
  ttl?: ChatTtlOption;
};

export function ChatPage({ ttl }: Props): React.ReactElement {
  const { chatId: rawChatId } = useParams<{ chatId: string }>();
  const chatId = rawChatId?.toLowerCase();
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
    sendReaction,
    deleteMessage,
    panicWipe,
    disconnect,
    retryConnection,
    typingStart,
    typingStop,
    sendReadReceipt,
    burnMessage,
    acknowledgePeerIdentityChange,
    getReportableMessages,
    sendReport,
    blockCurrentChat,
    setNickname,
  } = useChatSession(chatId as ChatId | null, { chatTtl: ttl });

  const [settingsOpen, setSettingsOpen] = useState(false);
  const [safetyOpen, setSafetyOpen] = useState(false);
  const [wipeConfirmOpen, setWipeConfirmOpen] = useState(false);
  const [leaveConfirmOpen, setLeaveConfirmOpen] = useState(false);
  const [wipeStep, setWipeStep] = useState(0);
  /** True while waiting for the server to confirm a wipe (up to 8 s). */
  const [wiping, setWiping] = useState(false);
  const [reportModalOpen, setReportModalOpen] = useState(false);
  /** Set when reporting one message; null when reporting the chat. */
  const [reportMessageId, setReportMessageId] = useState<string | null>(null);
  const [blockConfirmOpen, setBlockConfirmOpen] = useState(false);
  const [blockStep, setBlockStep] = useState(0);
  const [blocking, setBlocking] = useState(false);
  const [identityNoticeDismissed, setIdentityNoticeDismissed] = useState(false);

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
    if (!state.participantJoinedAt) return;
    showToast({ message: "Your contact joined", kind: "success" });
  }, [state.participantJoinedAt, showToast]);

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

  // Wipe notification (only show toast when not already showing the full-screen wipe state)
  useEffect(() => {
    if (!state.chatWiped) return;
    showToast({
      message: "Chat wiped for both of you",
      kind: "info",
      duration: 4000,
    });
  }, [state.chatWiped, showToast]);

  // OQ4: peer's security identity changed — sending is blocked until re-verified.
  useEffect(() => {
    if (!state.peerIdentityBlocked) return;
    showToast({
      message:
        "Your contact's safety number changed. Check it before you send anything else.",
      kind: "error",
      duration: 6000,
    });
  }, [state.peerIdentityBlocked, showToast]);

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

  const handleLeave = useCallback(() => {
    setLeaveConfirmOpen(true);
  }, []);

  const confirmLeave = useCallback(() => {
    disconnect();
    navigate("/");
  }, [disconnect, navigate]);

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
    async (category: ReportCategory, messages: ReportedMessageDto[], note?: string) => {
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

  const myDeviceId = state.identity?.deviceId ?? "";
  const renderList = useMemo(
    () => buildRenderList(state.messages, myDeviceId),
    [state.messages, myDeviceId],
  );

  if (!chatId) {
    navigate("/");
    return <></>;
  }

  // P6 — Room burned full-screen state
  if (state.chatWiped) {
    return (
      <>
        <main className="center-screen">
          <Flame size={48} className="ended-icon" aria-hidden="true" />
          <h1 className="ended-title">This chat is gone.</h1>
          <p className="body-text ended-body">Every message was wiped, for both of you and from our server.</p>
          <Button onClick={() => navigate("/")}>Start a new chat</Button>
        </main>
        <ToastContainer toasts={toasts} onDismiss={dismissToast} />
      </>
    );
  }

  // §3.2 — this code's rendezvous has been frozen by a block (this device's
  // own block action, the peer's, or a (re)join hitting an already-frozen
  // code). Distinct copy from chatWiped: nothing was deleted, the code is
  // just permanently unusable now.
  if (state.chatFrozen) {
    return (
      <>
        <main className="center-screen">
          <Ban size={48} className="ended-icon" aria-hidden="true" />
          <h1 className="ended-title">This chat is blocked.</h1>
          <p className="body-text ended-body">It's closed for both of you, and this browser won't open the code again.</p>
          <Button onClick={() => navigate("/")}>Start a new chat</Button>
        </main>
        <ToastContainer toasts={toasts} onDismiss={dismissToast} />
      </>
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
            onLeave={handleLeave}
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

          {/* New/unavailable device identity: say so instead of letting it show up later as
              "old messages look like someone else's". Not shown when the keys are recognised. */}
          {!identityNoticeDismissed &&
            (state.identityConfidence === "new" ||
              state.identityConfidence === "unavailable") && (
              <div className="banner">
                <Info size={16} className="banner-icon" aria-hidden="true" />
                {state.identityConfidence === "unavailable"
                  ? "This browser can't store your keys, so you'll get new ones next visit."
                  : "Made new keys for this browser."}
                <button type="button" className="link-btn" onClick={() => setIdentityNoticeDismissed(true)}>
                  Dismiss
                </button>
              </div>
            )}

          {/* OQ4 — peer identity changed, sending is blocked until re-verified */}
          {state.peerIdentityBlocked && (
            <div className="banner banner-danger" role="alert">
              <ShieldAlert size={16} className="banner-icon" aria-hidden="true" />
              Your contact's safety number changed. Sending is paused.
              <button type="button" className="link-btn" onClick={() => setSafetyOpen(true)}>
                Verify safety number
              </button>
              <button type="button" className="link-btn" onClick={acknowledgePeerIdentityChange}>
                I've checked, resume
              </button>
            </div>
          )}

          {/* Messages — only this region scrolls */}
          <div ref={listRef} onScroll={handleScroll} className="chat-log">
            {state.messages.length === 0 ? (
              <EmptyState chatId={chatId} />
            ) : (
              <>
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
                      onDelete={(id) => deleteMessage(id as Parameters<typeof deleteMessage>[0])}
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
            disabled={state.status !== "connected" || state.peerIdentityBlocked}
            placeholder={
              state.peerIdentityBlocked
                ? "Paused until you check the safety number"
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

      <Dialog open={leaveConfirmOpen} onClose={() => setLeaveConfirmOpen(false)} title="Leave this chat?">
        <p className="body-text">
          You can come back with the same code, unless the chat gets wiped or blocked.
        </p>
        <div className="dialog-actions">
          <Button variant="secondary" block data-autofocus onClick={() => setLeaveConfirmOpen(false)}>
            Stay
          </Button>
          <Button variant="danger" block onClick={confirmLeave}>
            Leave
          </Button>
        </div>
      </Dialog>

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

      <ReportModal
        open={reportModalOpen}
        onClose={() => setReportModalOpen(false)}
        returnFocus={reportMessageId === null ? menuTriggerRef : undefined}
        getReportableMessages={() => getReportableMessages(reportMessageId ?? undefined)}
        onSubmit={handleReportSubmit}
        myParticipantId={state.participantId}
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
