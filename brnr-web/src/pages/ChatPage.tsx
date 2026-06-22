import React, { useCallback, useEffect, useRef, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { Shield, Lock } from "lucide-react";
import type { ChatId, ChatTtlOption } from "@brnr/contracts";
import { MessageBubble } from "../components/chat/MessageBubble";
import { ChatHeader } from "../components/chat/ChatHeader";
import { Composer } from "../components/chat/Composer";
import { TypingIndicator } from "../components/chat/TypingIndicator";
import { EmptyState } from "../components/chat/EmptyState";
import { Modal } from "../components/ui/Modal";
import { Button } from "../components/ui/Button";
import { SettingsDrawer } from "../components/settings/SettingsDrawer";
import { ToastContainer, useToast } from "../components/ui/Toast";
import { useChatSession } from "../hooks/useChatSession";
import { usePreferences } from "../hooks/usePreferences";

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
    setRandomChatAvailable,
    setOnboardingCompleted,
  } = usePreferences();

  const { toasts, show: showToast, dismiss: dismissToast } = useToast();

  const {
    state,
    sendMessage,
    deleteMessage,
    panicWipe,
    disconnect,
    retryConnection,
    typingStart,
    typingStop,
    sendReadReceipt,
    burnMessage,
  } = useChatSession(chatId as ChatId | null, { chatTtl: ttl });

  const [settingsOpen, setSettingsOpen] = useState(false);
  const [safetyOpen, setSafetyOpen] = useState(false);
  const [wipeConfirmOpen, setWipeConfirmOpen] = useState(false);
  const [leaveConfirmOpen, setLeaveConfirmOpen] = useState(false);
  const [wipeStep, setWipeStep] = useState(0);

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

  // Wipe notification
  useEffect(() => {
    if (!state.chatWiped) return;
    showToast({ message: "Chat wiped", kind: "info", duration: 4000 });
  }, [state.chatWiped, showToast]);

  // Connection error retry notification
  useEffect(() => {
    if (state.status === "error") {
      showToast({ message: "Connection lost. Tap to retry.", kind: "error", duration: 6000 });
    }
  }, [state.status, showToast]);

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

  if (!chatId) {
    navigate("/");
    return <></>;
  }

  const myDeviceId = state.identity?.deviceId ?? "";

  return (
    <>
      <div
        className="page-enter"
        style={{
          display: "flex",
          flexDirection: "column",
          height: "100dvh",
          background: "var(--bg)",
          position: "relative",
          overflow: "hidden",
        }}
      >
        {/* Centered chat column */}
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
          />

          {/* Status banners */}
          {state.status === "connecting" && (
            <div
              style={{
                padding: "8px 16px",
                background: "rgba(217,119,6,0.08)",
                borderBottom: "1px solid rgba(217,119,6,0.2)",
                fontSize: 13,
                color: "#D97706",
                textAlign: "center",
              }}
            >
              Connecting… Messages will appear once you're in.
            </div>
          )}
          {state.status === "error" && (
            <div
              style={{
                padding: "8px 16px",
                background: "rgba(255,59,48,0.08)",
                borderBottom: "1px solid rgba(255,59,48,0.2)",
                fontSize: 13,
                color: "var(--danger)",
                textAlign: "center",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                gap: 8,
              }}
            >
              Connection failed.{" "}
              <button
                onClick={retryConnection}
                style={{
                  color: "var(--fg)",
                  fontWeight: 600,
                  background: "none",
                  border: "none",
                  cursor: "pointer",
                  fontSize: 13,
                  padding: 0,
                }}
              >
                Try again
              </button>
            </div>
          )}

          {/* Messages */}
          <div
            ref={listRef}
            onScroll={handleScroll}
            style={{
              flex: 1,
              overflowY: "auto",
              padding: "16px 16px 8px",
              display: "flex",
              flexDirection: "column",
              gap: 10,
              scrollBehavior: "smooth",
            }}
          >
            {state.messages.length === 0 ? (
              <EmptyState chatId={chatId} />
            ) : (
              <>
                {state.messages.map((msg) => (
                  <MessageBubble
                    key={msg.messageId}
                    msg={msg}
                    mine={msg.senderDeviceId === myDeviceId}
                    peerSeenMessageId={state.peerSeenMessageId}
                    onDelete={(id) => deleteMessage(id as Parameters<typeof deleteMessage>[0])}
                    onBurn={(id) => burnMessage(id)}
                    onReadReceipt={prefs.showReadReceipts ? sendReadReceipt : undefined}
                    showReadReceipts={prefs.showReadReceipts}
                  />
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
                bottom: 80,
                left: "50%",
                transform: "translateX(-50%)",
                background: "var(--panel)",
                border: "1px solid var(--border)",
                borderRadius: "var(--r-full)",
                padding: "6px 14px",
                fontSize: 12,
                color: "var(--text-muted)",
                cursor: "pointer",
                boxShadow: "var(--shadow-md)",
                animation: "fadeSlideUp 200ms var(--ease-out) both",
                zIndex: 50,
              }}
            >
              ↓ New messages
            </button>
          )}

          {/* E2EE badge */}
          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              gap: 5,
              padding: "4px 0",
              fontSize: 11,
              color: "var(--text-muted)",
            }}
          >
            <Lock size={10} />
            End-to-end encrypted · messages are ephemeral
          </div>

          <Composer
            onSend={(text, opts) =>
              sendMessage(text, opts)
            }
            onTypingStart={typingStart}
            onTypingStop={typingStop}
            disabled={state.status !== "connected"}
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
        randomChatAvailable={prefs.randomChatAvailable}
        onThemeChange={setTheme}
        onSoundChange={setSoundEnabled}
        onReadReceiptsChange={setShowReadReceipts}
        onRandomChatChange={setRandomChatAvailable}
        onResetOnboarding={() => setOnboardingCompleted(false)}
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
        <div style={{ display: "flex", gap: 10 }}>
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
        <div style={{ display: "flex", gap: 10 }}>
          <Button
            variant="secondary"
            size="md"
            fullWidth
            onClick={() => { setWipeConfirmOpen(false); setWipeStep(0); }}
          >
            Cancel
          </Button>
          <Button variant="danger" size="md" fullWidth onClick={confirmWipe}>
            {wipeStep === 0 ? "Wipe" : "Confirm Wipe"}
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
