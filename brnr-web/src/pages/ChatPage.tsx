import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { Shield } from "lucide-react";
import type { ChatId, ChatTtlOption, ReportCategory, ReportedMessageDto } from "@brnr/contracts";
import type { DecryptedMessage } from "../hooks/useChatSession";
import { MessageBubble } from "../components/chat/MessageBubble";
import { ChatHeader } from "../components/chat/ChatHeader";
import { Composer } from "../components/chat/Composer";
import { TypingIndicator } from "../components/chat/TypingIndicator";
import { EmptyState } from "../components/chat/EmptyState";
import { ReportModal } from "../components/ReportModal";
import { Modal } from "../components/ui/Modal";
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
  return (
    <div
      style={{
        display: "flex",
        alignItems: "center",
        gap: 10,
        margin: "12px 0 4px",
        userSelect: "none",
      }}
    >
      <div style={{ flex: 1, height: 1, background: "var(--border)" }} />
      <span
        style={{
          fontSize: 11,
          color: "var(--text-muted)",
          fontWeight: 500,
          whiteSpace: "nowrap",
          letterSpacing: "0.03em",
        }}
      >
        {label}
      </span>
      <div style={{ flex: 1, height: 1, background: "var(--border)" }} />
    </div>
  );
}

// ────────────────────────────────────────────────────────────────────────────

// Error code → toast message map (P6)
const ERROR_TOASTS: Record<string, string> = {
  CHAT_FULL: "This room is full — max 2 participants",
  RATE_LIMITED: "Slow down — you're sending too fast",
  UNAUTHENTICATED: "Session expired — please reload",
  DEVICE_NOT_REGISTERED: "Device not recognized — please reload",
  NONCE_REUSED: "Action already performed",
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
    setSoundEnabled,
    setShowReadReceipts,
    setOnboardingCompleted,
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
  const [reportModalOpen, setReportModalOpen] = useState(false);
  const [blockConfirmOpen, setBlockConfirmOpen] = useState(false);
  const [blockStep, setBlockStep] = useState(0);
  const [blocking, setBlocking] = useState(false);
  const [identityNoticeDismissed, setIdentityNoticeDismissed] = useState(false);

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
    showToast({ message: "Someone joined the chat", kind: "success" });
  }, [state.participantJoinedAt, showToast]);

  // P6: Error code toasts
  useEffect(() => {
    if (!state.lastErrorCode) return;
    const msg = ERROR_TOASTS[state.lastErrorCode];
    if (msg) showToast({ message: msg, kind: "error", duration: 5000 });
    else if (state.status === "error") {
      showToast({ message: "Connection lost. Tap to retry.", kind: "error", duration: 6000 });
    }
  }, [state.lastErrorCode, state.status, showToast]);

  // Wipe notification (only show toast when not already showing the full-screen wipe state)
  useEffect(() => {
    if (!state.chatWiped) return;
    showToast({ message: "Chat wiped", kind: "info", duration: 4000 });
  }, [state.chatWiped, showToast]);

  // OQ4: peer's security identity changed — sending is blocked until re-verified.
  useEffect(() => {
    if (!state.peerIdentityBlocked) return;
    showToast({
      message: "This contact's security code changed. Verify to keep chatting.",
      kind: "error",
      duration: 6000,
    });
  }, [state.peerIdentityBlocked, showToast]);

  // Connection error retry notification (fallback if no error code)
  useEffect(() => {
    if (state.status === "error" && !state.lastErrorCode) {
      showToast({ message: "Connection lost. Tap to retry.", kind: "error", duration: 6000 });
    }
  }, [state.status, state.lastErrorCode, showToast]);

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
    if (wipeStep === 0) {
      showToast({ message: "Tap Wipe again to confirm", kind: "info" });
      setWipeStep(1);
      return;
    }
    panicWipe();
    setWipeConfirmOpen(false);
    setWipeStep(0);
  }, [wipeStep, panicWipe, showToast]);

  const handleReport = useCallback(() => {
    setReportModalOpen(true);
  }, []);

  const handleReportSubmit = useCallback(
    async (category: ReportCategory, messages: ReportedMessageDto[], note?: string) => {
      const res = await sendReport(category, messages, note);
      showToast({ message: "Report submitted — thank you.", kind: "success", duration: 4000 });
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
      showToast({ message: "Tap Block again to confirm", kind: "info" });
      setBlockStep(1);
      return;
    }
    setBlocking(true);
    blockCurrentChat()
      .catch(() => {
        showToast({ message: "Couldn't block chat — please try again", kind: "error" });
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
        <div
          style={{
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            justifyContent: "center",
            flex: 1,
            padding: "32px 24px",
            background: "var(--bg)",
            textAlign: "center",
            animation: "fadeSlideUp 350ms var(--ease-out) both",
          }}
        >
          <div style={{ fontSize: 72, marginBottom: 24, animation: "pulse 2s ease-in-out infinite" }}>
            🔥
          </div>
          <h1
            style={{
              fontSize: "clamp(24px, 7vw, 32px)",
              fontWeight: 900,
              color: "var(--text-primary)",
              letterSpacing: "-0.02em",
              marginBottom: 12,
            }}
          >
            This conversation is gone.
          </h1>
          <p
            style={{
              fontSize: 16,
              color: "var(--text-muted)",
              lineHeight: 1.6,
              maxWidth: 340,
              marginBottom: 40,
            }}
          >
            All messages have been permanently deleted.
          </p>
          <button
            onClick={() => navigate("/")}
            style={{
              padding: "16px 32px",
              minHeight: 56,
              background: "var(--fg)",
              border: "none",
              borderRadius: "var(--r-lg)",
              color: "#fff",
              fontSize: 16,
              fontWeight: 700,
              cursor: "pointer",
              fontFamily: "var(--font-sans)",
            }}
          >
            Start a new chat →
          </button>
        </div>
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
        <div
          style={{
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            justifyContent: "center",
            flex: 1,
            padding: "32px 24px",
            background: "var(--bg)",
            textAlign: "center",
            animation: "fadeSlideUp 350ms var(--ease-out) both",
          }}
        >
          <div style={{ fontSize: 72, marginBottom: 24 }}>🚫</div>
          <h1
            style={{
              fontSize: "clamp(24px, 7vw, 32px)",
              fontWeight: 900,
              color: "var(--text-primary)",
              letterSpacing: "-0.02em",
              marginBottom: 12,
            }}
          >
            This chat is blocked.
          </h1>
          <p
            style={{
              fontSize: 16,
              color: "var(--text-muted)",
              lineHeight: 1.6,
              maxWidth: 340,
              marginBottom: 40,
            }}
          >
            This code can never be rejoined, on any device.
          </p>
          <button
            onClick={() => navigate("/")}
            style={{
              padding: "16px 32px",
              minHeight: 56,
              background: "var(--fg)",
              border: "none",
              borderRadius: "var(--r-lg)",
              color: "#fff",
              fontSize: 16,
              fontWeight: 700,
              cursor: "pointer",
              fontFamily: "var(--font-sans)",
            }}
          >
            Start a new chat →
          </button>
        </div>
        <ToastContainer toasts={toasts} onDismiss={dismissToast} />
      </>
    );
  }

  return (
    <>
      <div
        className="page-enter"
        style={{
          display: "flex",
          flexDirection: "column",
          height: "100%",
          background: "var(--bg)",
          overflow: "hidden",
        }}
      >
        {/* Centered chat column — fills viewport, only messages scroll */}
        <div
          style={{
            display: "flex",
            flexDirection: "column",
            height: "100%",
            maxWidth: "var(--chat-max-width)",
            margin: "0 auto",
            width: "100%",
            position: "relative",
          }}
        >
          <ChatHeader
            chatId={chatId}
            status={state.status}
            onLeave={handleLeave}
            onPanicWipe={handlePanicWipe}
            onOpenSettings={() => setSettingsOpen(true)}
            onShowSafety={() => setSafetyOpen(true)}
            onReport={handleReport}
            onBlock={handleBlock}
            myIdentitySignPkB64={state.identity?.bundle.identitySignPkB64 ?? null}
            peerIdentitySignPkB64={state.peerIdentitySignPkB64}
            expiresAt={state.expiresAt}
            peerActiveRecently={state.peerActiveRecently}
            peerNickname={state.peerNickname}
          />

          {/* Error retry bar */}
          {state.status === "error" && (
            <div
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                gap: 10,
                padding: "7px 16px",
                background: "rgba(255,59,48,0.07)",
                borderBottom: "1px solid rgba(255,59,48,0.18)",
                fontSize: 13,
                color: "var(--danger)",
                flexShrink: 0,
              }}
            >
              Connection lost.
              <button
                onClick={retryConnection}
                style={{
                  color: "var(--text-primary)",
                  fontWeight: 600,
                  background: "none",
                  border: "none",
                  cursor: "pointer",
                  fontSize: 13,
                  padding: "0 4px",
                  textDecoration: "underline",
                  textUnderlineOffset: 2,
                }}
              >
                Retry
              </button>
            </div>
          )}

          {/* New/unavailable device identity — surfaces what used to be a
              silent re-mint (or IndexedDB unavailability) instead of letting
              it present later as an unexplained "old messages look like
              someone else's" bug. Not shown for the common "recognized" case. */}
          {!identityNoticeDismissed &&
            (state.identityConfidence === "new" ||
              state.identityConfidence === "unavailable") && (
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  flexWrap: "wrap",
                  gap: 10,
                  padding: "7px 16px",
                  background: "rgba(217,119,6,0.09)",
                  borderBottom: "1px solid rgba(217,119,6,0.22)",
                  fontSize: 13,
                  color: "#D97706",
                  flexShrink: 0,
                  textAlign: "center",
                }}
              >
                {state.identityConfidence === "unavailable"
                  ? "This browser can't persist your device identity — it won't be remembered next visit."
                  : "New device identity created for this browser."}
                <button
                  onClick={() => setIdentityNoticeDismissed(true)}
                  style={{
                    color: "var(--text-primary)",
                    fontWeight: 600,
                    background: "none",
                    border: "none",
                    cursor: "pointer",
                    fontSize: 13,
                    padding: "0 4px",
                    textDecoration: "underline",
                    textUnderlineOffset: 2,
                  }}
                >
                  Dismiss
                </button>
              </div>
            )}

          {/* OQ4 — peer identity changed, sending is blocked until re-verified */}
          {state.peerIdentityBlocked && (
            <div
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                flexWrap: "wrap",
                gap: 10,
                padding: "7px 16px",
                background: "rgba(217,119,6,0.09)",
                borderBottom: "1px solid rgba(217,119,6,0.22)",
                fontSize: 13,
                color: "#D97706",
                flexShrink: 0,
                textAlign: "center",
              }}
            >
              This contact's security code changed. Sending is paused.
              <button
                onClick={() => {
                  setSafetyOpen(true);
                }}
                style={{
                  color: "var(--text-primary)",
                  fontWeight: 600,
                  background: "none",
                  border: "none",
                  cursor: "pointer",
                  fontSize: 13,
                  padding: "0 4px",
                  textDecoration: "underline",
                  textUnderlineOffset: 2,
                }}
              >
                Verify safety number
              </button>
              <button
                onClick={acknowledgePeerIdentityChange}
                style={{
                  color: "var(--text-primary)",
                  fontWeight: 600,
                  background: "none",
                  border: "none",
                  cursor: "pointer",
                  fontSize: 13,
                  padding: "0 4px",
                  textDecoration: "underline",
                  textUnderlineOffset: 2,
                }}
              >
                I've verified — resume
              </button>
            </div>
          )}

          {/* Messages — only this region scrolls */}
          <div
            ref={listRef}
            onScroll={handleScroll}
            style={{
              flex: 1,
              minHeight: 0, // ← critical: lets this flex child shrink below content height
              overflowY: "auto",
              padding: "12px 14px 4px",
              display: "flex",
              flexDirection: "column",
              overscrollBehavior: "contain",
            }}
          >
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
                      senderNickname={mine ? null : state.peerNickname}
                    />
                  </React.Fragment>
                ))}
                <TypingIndicator visible={state.isPeerTyping} />
                <div ref={messagesEndRef} />
              </>
            )}
          </div>

          {/* Jump to bottom */}
          {jumpVisible && (
            <button
              onClick={() => {
                messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
                setJumpVisible(false);
              }}
              style={{
                position: "absolute",
                bottom: 76,
                left: "50%",
                transform: "translateX(-50%)",
                background: "var(--panel2)",
                border: "1px solid var(--border)",
                borderRadius: "var(--r-full)",
                padding: "6px 16px",
                fontSize: 12,
                fontWeight: 500,
                color: "var(--text-muted)",
                cursor: "pointer",
                boxShadow: "var(--shadow-md)",
                animation: "fadeSlideUp 200ms var(--ease-out) both",
                zIndex: 50,
                whiteSpace: "nowrap",
              }}
            >
              ↓ New messages
            </button>
          )}

          <Composer
            onSend={(text, opts) => sendMessage(text, opts)}
            onTypingStart={typingStart}
            onTypingStop={typingStop}
            disabled={state.status !== "connected" || state.peerIdentityBlocked}
            placeholder={state.peerIdentityBlocked ? "Sending paused — verify to continue" : undefined}
          />
        </div>
      </div>

      {/* Toast notifications */}
      <ToastContainer toasts={toasts} onDismiss={dismissToast} />

      {/* Settings drawer */}
      <SettingsDrawer
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        themeMode={prefs.themeMode}
        soundEnabled={prefs.soundEnabled}
        showReadReceipts={prefs.showReadReceipts}
        onThemeChange={setTheme}
        onSoundChange={setSoundEnabled}
        onReadReceiptsChange={setShowReadReceipts}
        onResetOnboarding={() => setOnboardingCompleted(false)}
        chatId={chatId}
        myNickname={state.myNickname}
        onSetNickname={setNickname}
      />

      {/* Leave confirmation */}
      <Modal
        open={leaveConfirmOpen}
        onClose={() => setLeaveConfirmOpen(false)}
        title="Leave this chat?"
      >
        <p style={{ fontSize: 14, color: "var(--text-muted)", lineHeight: 1.6, marginBottom: 20 }}>
          You'll leave on this device. Rejoin anytime with the same code.
        </p>
        <div style={{ display: "flex", flexWrap: "wrap", gap: 10 }}>
          <Button
            variant="secondary"
            size="md"
            fullWidth
            onClick={() => setLeaveConfirmOpen(false)}
          >
            Stay
          </Button>
          <Button variant="danger" size="md" fullWidth onClick={confirmLeave}>
            Leave
          </Button>
        </div>
      </Modal>

      {/* Wipe confirmation */}
      <Modal
        open={wipeConfirmOpen}
        onClose={() => { setWipeConfirmOpen(false); setWipeStep(0); }}
        title="Wipe chat for everyone?"
      >
        <p style={{ fontSize: 14, color: "var(--text-muted)", lineHeight: 1.6, marginBottom: 8 }}>
          This clears the entire chat for everyone in it.
        </p>
        <p style={{ fontSize: 14, color: "var(--danger)", lineHeight: 1.6, marginBottom: 20 }}>
          This cannot be undone. All messages will be gone for everyone.
        </p>
        <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
          <Button variant="danger" size="md" fullWidth onClick={confirmWipe}>
            {wipeStep === 0 ? "Wipe chat" : "Confirm — wipe for everyone"}
          </Button>
          <Button
            variant="secondary"
            size="md"
            fullWidth
            onClick={() => { setWipeConfirmOpen(false); setWipeStep(0); }}
          >
            Cancel
          </Button>
        </div>
      </Modal>

      {/* Report modal */}
      <ReportModal
        open={reportModalOpen}
        onClose={() => setReportModalOpen(false)}
        getReportableMessages={getReportableMessages}
        onSubmit={handleReportSubmit}
        myParticipantId={state.participantId}
      />

      {/* Block confirmation */}
      <Modal
        open={blockConfirmOpen}
        onClose={() => { setBlockConfirmOpen(false); setBlockStep(0); }}
        title="Block this chat?"
      >
        <p style={{ fontSize: 14, color: "var(--text-muted)", lineHeight: 1.6, marginBottom: 8 }}>
          This chat will be frozen — you and the other participant will both be disconnected, and
          this code can never be rejoined.
        </p>
        <p style={{ fontSize: 14, color: "var(--danger)", lineHeight: 1.6, marginBottom: 20 }}>
          This cannot be undone.
        </p>
        <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
          <Button variant="danger" size="md" fullWidth loading={blocking} onClick={confirmBlock}>
            {blockStep === 0 ? "Block chat" : "Confirm — block chat"}
          </Button>
          <Button
            variant="secondary"
            size="md"
            fullWidth
            onClick={() => { setBlockConfirmOpen(false); setBlockStep(0); }}
          >
            Cancel
          </Button>
        </div>
      </Modal>

      {/* Safety number modal */}
      <Modal
        open={safetyOpen}
        onClose={() => setSafetyOpen(false)}
        title="Safety number"
      >
        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: 12,
            padding: "12px 16px",
            background: "var(--panel2)",
            borderRadius: "var(--r-lg)",
            marginBottom: 16,
          }}
        >
          <Shield size={20} color="var(--fg)" />
          <div>
            <p style={{ fontSize: 14, fontWeight: 600, color: "var(--text-primary)" }}>
              End-to-end encrypted
            </p>
            <p style={{ fontSize: 12, color: "var(--text-muted)", marginTop: 2 }}>
              Your messages can only be read by people in this chat.
            </p>
          </div>
        </div>
        <p style={{ fontSize: 13, color: "var(--text-muted)", lineHeight: 1.6, marginBottom: 16 }}>
          Compare your chat code with your contact over a separate channel. If it matches, your conversation is secure.
        </p>
        <div
          style={{
            fontFamily: "var(--font-mono)",
            fontSize: 18,
            fontWeight: 700,
            letterSpacing: "0.12em",
            color: "var(--fg)",
            textAlign: "center",
            padding: "16px",
            background: "var(--panel2)",
            borderRadius: "var(--r-lg)",
            border: "1px solid var(--border)",
          }}
        >
          {chatId?.toUpperCase()}
        </div>
      </Modal>
    </>
  );
}
