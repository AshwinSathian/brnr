import type { ChatId, MessageEnvelope, UUID } from "@brnr/contracts";
import { MAX_MESSAGE_LEN } from "@brnr/contracts";
import { MaterialIcons } from "@expo/vector-icons";
import * as Clipboard from "expo-clipboard";
import * as Crypto from "expo-crypto";
import * as Haptics from "expo-haptics";
import React, { useMemo, useRef, useState } from "react";
import {
  Animated,
  Keyboard,
  KeyboardAvoidingView,
  KeyboardEvent,
  LayoutAnimation,
  Platform,
  Share,
  StyleSheet,
  Text,
  TextInput,
  UIManager,
  View,
} from "react-native";
import {
  SafeAreaView,
  useSafeAreaInsets,
} from "react-native-safe-area-context";
import { ConfirmSheet } from "../components/ConfirmSheet";
import { PressableScale } from "../components/PressableScale";
import { Toast, type ToastState } from "../components/Toast";
import { sessionStore } from "../state/session";
import { fonts, type MatrixColors } from "../styles/theme";
import { useAppTheme } from "../theme/AppThemeContext";
import { ChatHeader } from "./chat/ChatHeader";
import { ChatMessageList } from "./chat/ChatMessageList";
import type { LocalPending, Row } from "./chat/types";

type Props = Readonly<{
  chatId: ChatId;
  deviceId: UUID;
  connectionStatus: "disconnected" | "connecting" | "connected" | "error";
  messages: ReadonlyArray<MessageEnvelope>;
  onSend: (text: string, clientMessageId: UUID) => Promise<void>;
  onDelete: (messageId: UUID) => Promise<void>;
  onDisconnect: () => void;
  onPanicWipe: () => void;

  // onRetryFailed: (clientMessageId: UUID) => Promise<void>;
  // onCancelLocalMessage: (clientMessageId: UUID) => void;
}>;

function canDeleteMessage(msg: MessageEnvelope, deviceId: UUID): boolean {
  return msg.senderDeviceId === deviceId;
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null;
}

function getClientMessageId(env: MessageEnvelope): string | null {
  const maybe = env as unknown;
  if (!isRecord(maybe)) return null;
  const v = maybe["clientMessageId"];
  return typeof v === "string" && v.length > 0 ? v : null;
}

const COMPOSER_MIN_H = 44;
const COMPOSER_MAX_H = 140;
const COMPOSER_PADDING = 12;
const COMPOSER_VERTICAL_PADDING = COMPOSER_PADDING * 2;
const LIST_BOTTOM_GAP = 12;

// NEW: line-snapped growth (must match styles.input)
const INPUT_LINE_HEIGHT = 20;
const INPUT_PADDING_V = 10 + 10; // paddingTop + paddingBottom

function clamp(n: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, n));
}

function enableLayoutAnimationsIfNeeded(): void {
  // LayoutAnimation is experimental on Android and needs this flag.
  // It is safe to call multiple times.
  if (Platform.OS !== "android") return;
  if (UIManager.setLayoutAnimationEnabledExperimental) {
    UIManager.setLayoutAnimationEnabledExperimental(true);
  }
}

function safeHapticImpact(): void {
  // Never throw in environments where haptics aren't supported.
  try {
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
  } catch {
    // ignore
  }
}

function safeHapticWarning(): void {
  try {
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning);
  } catch {
    // ignore
  }
}

function safeHapticSelection(): void {
  try {
    void Haptics.selectionAsync();
  } catch {
    // ignore
  }
}

export function ChatScreen(props: Props): React.ReactElement {
  const { colors: C } = useAppTheme();
  const styles = React.useMemo(() => createStyles(C), [C]);
  enableLayoutAnimationsIfNeeded();

  const insets = useSafeAreaInsets();

  const [text, setText] = useState("");
  const [pending, setPending] = useState<ReadonlyArray<LocalPending>>([]);
  const pendingByLocalId = useRef(new Map<string, LocalPending>());
  const [toast, setToast] = useState<ToastState | null>(null);

  const remaining = useMemo(() => MAX_MESSAGE_LEN - text.length, [text]);

  // Composer autogrow (Animated height)
  const composerH = useRef(new Animated.Value(COMPOSER_MIN_H)).current;
  const [composerHVal, setComposerHVal] = useState(COMPOSER_MIN_H);

  // TextInput ref (for caret visibility once scrolling starts)
  const inputRef = useRef<TextInput | null>(null);
  const [headerHeight, setHeaderHeight] = useState(0);
  const [keyboardShown, setKeyboardShown] = useState(false);
  const [keyboardHeight, setKeyboardHeight] = useState(0);
  const [rootHeight, setRootHeight] = useState(0);
  const [baseRootHeight, setBaseRootHeight] = useState(0);

  function setComposerHeight(next: number): void {
    const clamped = clamp(next, COMPOSER_MIN_H, COMPOSER_MAX_H);
    if (clamped === composerHVal) return;
    setComposerHVal(clamped);
    Animated.timing(composerH, {
      toValue: clamped,
      duration: 110,
      useNativeDriver: false,
    }).start();
  }

  async function handleShareChatId(): Promise<void> {
    safeHapticImpact();
    try {
      await Share.share({
        message: `Join my BRNR chat: ${props.chatId}`,
      });
    } catch {
      setToast({ message: "Couldn't open share sheet", kind: "error" });
    }
  }

  async function handleCopyChatId(): Promise<void> {
    safeHapticImpact();
    try {
      await Clipboard.setStringAsync(props.chatId);
      setToast({ message: "Chat ID copied", kind: "success" });
    } catch {
      setToast({ message: "Couldn't copy Chat ID", kind: "error" });
    }
  }

  async function handleSend(): Promise<void> {
    const trimmed = text.trim();
    if (!trimmed) return;
    if (trimmed.length > MAX_MESSAGE_LEN) return;

    safeHapticImpact();

    const localId = `local:${Date.now()}:${Math.random().toString(16).slice(2)}`;
    const createdAt = new Date().toISOString();
    const clientMessageId = Crypto.randomUUID();

    // Reset input
    setText("");
    setComposerHeight(COMPOSER_MIN_H);

    const local: LocalPending = {
      localId,
      createdAt,
      text: trimmed,
      status: "pending",
      clientMessageId,
    };

    // In-memory only: stash plaintext so the UI never shows an "encrypted" placeholder.
    sessionStore.setPendingPlaintext(clientMessageId, trimmed, createdAt);

    // Animate insertion
    LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
    pendingByLocalId.current.set(localId, local);
    setPending((p) => [...p, local]);

    try {
      await props.onSend(trimmed, clientMessageId);
    } catch {
      const failed: LocalPending = { ...local, status: "failed" };
      pendingByLocalId.current.set(localId, failed);
      sessionStore.markPendingFailed(clientMessageId);
      LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
      setPending((p) => p.map((x) => (x.localId === localId ? failed : x)));
      setToast({ message: "Send failed", kind: "error" });
    }
  }

  React.useEffect(() => {
    if (pending.length === 0) return;

    const byClientId = new Map<string, MessageEnvelope>();
    for (const m of props.messages) {
      const cid = getClientMessageId(m);
      if (cid) byClientId.set(cid, m);
    }
    if (byClientId.size === 0) return;

    let changed = false;
    const nextPending = pending.map((p) => {
      const m = byClientId.get(p.clientMessageId);
      if (!m) return p;
      if (p.status === "sent" && p.serverMessageId === m.messageId) return p;

      changed = true;
      sessionStore.reconcilePendingToServer(
        p.clientMessageId,
        m.messageId,
        m.createdAt,
      );

      const updated: LocalPending = {
        ...p,
        status: "sent",
        serverMessageId: m.messageId,
      };
      pendingByLocalId.current.set(p.localId, updated);
      return updated;
    });

    if (changed) {
      LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
      setPending(nextPending);
    }
  }, [pending, props.messages, props.chatId]);

  React.useEffect(() => {
    if (Platform.OS !== "android") return;

    function onKeyboardDidShow(e: KeyboardEvent): void {
      setKeyboardShown(true);
      setKeyboardHeight(e.endCoordinates.height);
    }

    function onKeyboardDidHide(): void {
      setKeyboardShown(false);
      setKeyboardHeight(0);
    }

    const showSub = Keyboard.addListener("keyboardDidShow", onKeyboardDidShow);
    const hideSub = Keyboard.addListener("keyboardDidHide", onKeyboardDidHide);

    return () => {
      showSub.remove();
      hideSub.remove();
    };
  }, []);

  const merged = useMemo<ReadonlyArray<Row>>(() => {
    const localByClientId = new Map<string, LocalPending>();
    for (const l of pending) localByClientId.set(l.clientMessageId, l);

    const serverItems: Row[] = props.messages
      .slice()
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
      .filter((m) => {
        const cid = getClientMessageId(m);
        if (!cid) return true;
        return !localByClientId.has(cid);
      })
      .map((m) => ({ kind: "server", m }));

    const localItems: Row[] = pending
      .slice()
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
      .map((l) => ({ kind: "local", l }));

    const allItems = [...serverItems, ...localItems];
    return allItems.sort((a, b) => {
      const aCreated = a.kind === "server" ? a.m.createdAt : a.l.createdAt;
      const bCreated = b.kind === "server" ? b.m.createdAt : b.l.createdAt;
      return aCreated.localeCompare(bCreated);
    });
  }, [pending, props.messages]);

  // Keep a small comfortable gap above the composer while respecting device insets.
  const listBottomPad = insets.bottom + LIST_BOTTOM_GAP;
  const keyboardVerticalOffset =
    Platform.OS === "ios" ? insets.top : insets.top + headerHeight;
  const androidKeyboardCoveredByKav = Math.max(0, baseRootHeight - rootHeight);
  const androidComposerKeyboardInset =
    Platform.OS === "android" && keyboardShown
      ? Math.max(0, keyboardHeight - androidKeyboardCoveredByKav)
      : 0;

  type ConfirmKind = "delete" | "panic" | "disconnect" | "retry_failed";

  const [confirmOpen, setConfirmOpen] = useState(false);
  const [confirmBusy, setConfirmBusy] = useState(false);
  const [confirmKind, setConfirmKind] = useState<ConfirmKind>("delete");
  const [confirmDeleteId, setConfirmDeleteId] = useState<UUID | null>(null);
  const [confirmFailedClientId, setConfirmFailedClientId] =
    useState<UUID | null>(null);

  function openConfirmDelete(messageId: UUID): void {
    setConfirmKind("delete");
    setConfirmDeleteId(messageId);
    setConfirmOpen(true);
  }

  function openConfirmPanic(): void {
    setConfirmKind("panic");
    setConfirmDeleteId(null);
    setConfirmOpen(true);
  }

  function openConfirmDisconnect(): void {
    setConfirmKind("disconnect");
    setConfirmDeleteId(null);
    setConfirmOpen(true);
  }

  function openConfirmRetryFailed(clientMessageId: UUID): void {
    setConfirmKind("retry_failed");
    setConfirmFailedClientId(clientMessageId);
    setConfirmDeleteId(null);
    setConfirmOpen(true);
  }

  async function runConfirm(): Promise<void> {
    if (confirmBusy) return;
    setConfirmBusy(true);

    try {
      if (confirmKind === "delete") {
        if (!confirmDeleteId) return;
        await props.onDelete(confirmDeleteId);
        setToast({ message: "Message deleted", kind: "success" });
        return;
      }

      if (confirmKind === "panic") {
        safeHapticWarning();
        props.onPanicWipe();
        return;
      }

      if (confirmKind === "disconnect") {
        props.onDisconnect();
        return;
      }

      if (confirmKind === "retry_failed") {
        if (!confirmFailedClientId) return;
        // await props.onRetryFailed(confirmFailedClientId);
        setToast({ message: "Retrying…", kind: "success" });
        return;
      }
    } catch {
      setToast({ message: "Action failed", kind: "error" });
    } finally {
      setConfirmBusy(false);
      setConfirmOpen(false);
      setConfirmDeleteId(null);
      setConfirmFailedClientId(null);
    }
  }

  return (
    <SafeAreaView style={styles.safe} edges={["top", "bottom"]}>
      <Toast toast={toast} onHidden={() => setToast(null)} position="top" />

      <KeyboardAvoidingView
        style={styles.root}
        behavior={Platform.OS === "ios" ? "padding" : "height"}
        keyboardVerticalOffset={keyboardVerticalOffset}
        onLayout={(e) => {
          const { height } = e.nativeEvent.layout;
          setRootHeight(height);
          if (!keyboardShown) {
            setBaseRootHeight(height);
          }
        }}
      >
        <View
          onLayout={(e) => {
            setHeaderHeight(e.nativeEvent.layout.height);
          }}
        >
          <ChatHeader
            status={props.connectionStatus}
            onShare={() => void handleShareChatId()}
            onCopySecondary={() => void handleCopyChatId()}
            onPanic={() => {
              safeHapticSelection();
              openConfirmPanic();
            }}
            onDisconnect={() => {
              safeHapticSelection();
              openConfirmDisconnect();
            }}
          />
        </View>

        <ChatMessageList
          rows={merged}
          deviceId={props.deviceId}
          listPaddingBottom={listBottomPad}
          onRequestDelete={(messageId) => {
            safeHapticSelection();
            openConfirmDelete(messageId);
          }}
        />

        {/* WhatsApp-style composer with line-snapped growth */}
        <View
          style={[
            styles.composer,
            Platform.OS === "android"
              ? { marginBottom: androidComposerKeyboardInset }
              : null,
          ]}
        >
          <View style={styles.waRow}>
            <Animated.View
              style={[styles.inputShell, { height: composerH, flex: 1 }]}
            >
              <TextInput
                ref={(r) => {
                  inputRef.current = r;
                }}
                value={text}
                onChangeText={(t) => setText(t.slice(0, MAX_MESSAGE_LEN))}
                autoCorrect={true}
                autoCapitalize="sentences"
                multiline
                textAlignVertical="top"
                onContentSizeChange={(e) => {
                  const contentHeight = e.nativeEvent.contentSize.height;

                  // Snap growth to whole lines (WhatsApp-like)
                  const lines = Math.max(
                    1,
                    Math.ceil(
                      (contentHeight - INPUT_PADDING_V) / INPUT_LINE_HEIGHT,
                    ),
                  );

                  const nextHeight =
                    lines * INPUT_LINE_HEIGHT + INPUT_PADDING_V;
                  setComposerHeight(nextHeight);
                }}
                // Grow until max, then scroll inside.
                scrollEnabled={composerHVal >= COMPOSER_MAX_H}
                onSelectionChange={() => {
                  // Keep caret visible once we start scrolling (helps on Android).
                  if (composerHVal < COMPOSER_MAX_H) return;
                  requestAnimationFrame(() => {
                    (inputRef.current as any)?.scrollToEnd?.({
                      animated: false,
                    });
                  });
                }}
                style={styles.input}
              />

              {/* Inline remaining counter */}
              <Text style={styles.waCounter}>{remaining}</Text>
            </Animated.View>

            <PressableScale
              accessibilityRole="button"
              onPress={() => void handleSend()}
              disabled={text.trim().length === 0}
              style={[
                styles.waSendBtn,
                text.trim().length === 0 ? styles.waSendBtnDisabled : null,
              ]}
            >
              <MaterialIcons name="send" size={20} color={C.bg} />
            </PressableScale>
          </View>
        </View>
      </KeyboardAvoidingView>

      <ConfirmSheet
        visible={confirmOpen}
        danger={confirmKind === "panic" || confirmKind === "delete"}
        disabled={confirmBusy}
        title={
          confirmKind === "delete"
            ? "Delete this message?"
            : confirmKind === "panic"
              ? "Panic wipe this chat?"
              : confirmKind === "disconnect"
                ? "Disconnect?"
                : "Retry sending?"
        }
        message={
          confirmKind === "delete"
            ? "This removes the message from the chat."
            : confirmKind === "panic"
              ? "This wipes the chat for everyone. You cannot undo this."
              : confirmKind === "disconnect"
                ? "You can reconnect using the same Chat ID."
                : "This message failed to send."
        }
        cancelText={confirmKind === "retry_failed" ? "Cancel send" : "Cancel"}
        confirmText={
          confirmKind === "delete"
            ? "Delete"
            : confirmKind === "panic"
              ? "Panic wipe"
              : confirmKind === "disconnect"
                ? "Disconnect"
                : "Retry"
        }
        onCancel={() => {
          if (confirmBusy) return;

          if (confirmKind === "retry_failed" && confirmFailedClientId) {
            // props.onCancelLocalMessage(confirmFailedClientId);
          }

          setConfirmOpen(false);
          setConfirmDeleteId(null);
          setConfirmFailedClientId(null);
        }}
        onConfirm={() => void runConfirm()}
      />
    </SafeAreaView>
  );
}

function createStyles(C: MatrixColors): ReturnType<typeof StyleSheet.create> {
  return StyleSheet.create({
    safe: { flex: 1, backgroundColor: C.bg },
    root: { flex: 1, backgroundColor: C.bg, fontFamily: fonts.regular },
    composer: {
      borderTopWidth: 1,
      borderTopColor: C.border,
      padding: 12,
      backgroundColor: C.bg,
    },
    inputShell: {
      borderWidth: 1,
      borderColor: C.border,
      borderRadius: 12,
      backgroundColor: C.panel,
      overflow: "hidden",
    },
    input: {
      flex: 1,
      paddingHorizontal: 12,
      paddingTop: 10,
      paddingBottom: 10,
      fontSize: 16,
      lineHeight: INPUT_LINE_HEIGHT,
      color: C.fg,
      fontFamily: fonts.regular,
    },
    waRow: {
      flexDirection: "row",
      alignItems: "flex-end",
      gap: 10,
    },
    waCounter: {
      position: "absolute",
      right: 10,
      bottom: 6,
      fontSize: 12,
      color: C.muted,
      fontFamily: fonts.regular,
    },
    waSendBtn: {
      width: 44,
      height: 44,
      borderRadius: 999,
      backgroundColor: C.fg,
      alignItems: "center",
      justifyContent: "center",
    },
    waSendBtnDisabled: { opacity: 0.5 },
  });
}
