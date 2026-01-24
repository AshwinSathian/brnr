import type { MessageEnvelope, UUID } from "@brnr/contracts";
import { MAX_MESSAGE_LEN } from "@brnr/contracts";
import { MaterialIcons } from "@expo/vector-icons";
import * as Clipboard from "expo-clipboard";
import * as Crypto from "expo-crypto";
import * as Haptics from "expo-haptics";
import React, { useMemo, useRef, useState } from "react";
import {
  Animated,
  FlatList,
  KeyboardAvoidingView,
  LayoutAnimation,
  Platform,
  StyleSheet,
  Text,
  TextInput,
  UIManager,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { PressableScale } from "../components/PressableScale";
import { StatusPill } from "../components/StatusPill";
import { Toast, type ToastState } from "../components/Toast";
import { sessionStore } from "../state/session";
import { fonts, matrixTheme } from "../styles/theme";

type Props = Readonly<{
  chatId: UUID;
  deviceId: UUID;
  connectionStatus: "disconnected" | "connecting" | "connected" | "error";
  messages: ReadonlyArray<MessageEnvelope>;
  onSend: (text: string, clientMessageId: UUID) => Promise<void>;
  onDelete: (messageId: UUID) => Promise<void>;
  onDisconnect: () => void;
  onPanicWipe: () => void;
}>;

type LocalPending = Readonly<{
  localId: string;
  createdAt: string;
  text: string;
  status: "pending" | "sent" | "failed";
  clientMessageId: UUID;
  serverMessageId?: UUID;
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

type Row =
  | { kind: "server"; m: MessageEnvelope }
  | { kind: "local"; l: LocalPending };

function truncateChatId(chatId: string): string {
  const v = chatId.trim();
  if (v.length <= 14) return v;
  return `${v.slice(0, 8)}…${v.slice(-4)}`;
}

const C = matrixTheme.colors;

const COMPOSER_MIN_H = 44;
const COMPOSER_MAX_H = 140;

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
  enableLayoutAnimationsIfNeeded();

  const [text, setText] = useState("");
  const [pending, setPending] = useState<ReadonlyArray<LocalPending>>([]);
  const pendingByLocalId = useRef(new Map<string, LocalPending>());
  const listRef = useRef<FlatList<Row> | null>(null);

  const [toast, setToast] = useState<ToastState | null>(null);

  const pendingDeleteId = useRef<UUID | null>(null);
  const pendingDeleteTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const remaining = useMemo(() => MAX_MESSAGE_LEN - text.length, [text]);

  // Composer autogrow (Animated height)
  const composerH = useRef(new Animated.Value(COMPOSER_MIN_H)).current;
  const [composerHVal, setComposerHVal] = useState(COMPOSER_MIN_H);

  // TextInput ref (for caret visibility once scrolling starts)
  const inputRef = useRef<TextInput | null>(null);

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

    return [...serverItems, ...localItems];
  }, [pending, props.messages]);

  React.useEffect(() => {
    if (merged.length === 0) return;
    requestAnimationFrame(() => {
      listRef.current?.scrollToEnd({ animated: false });
    });
  }, [merged.length]);

  React.useEffect(() => {
    return () => {
      if (pendingDeleteTimer.current) {
        clearTimeout(pendingDeleteTimer.current);
        pendingDeleteTimer.current = null;
      }
    };
  }, []);

  return (
    <SafeAreaView style={styles.safe} edges={["top", "bottom"]}>
      <Toast toast={toast} onHidden={() => setToast(null)} position="top" />

      <KeyboardAvoidingView
        style={styles.root}
        behavior={Platform.OS === "ios" ? "padding" : undefined}
      >
        <View style={styles.header}>
          <View style={{ flex: 1, gap: 6 }}>
            <View style={styles.headerTopRow}>
              <StatusPill status={props.connectionStatus} />
            </View>
          </View>

          <PressableScale
            accessibilityRole="button"
            onPress={() => void handleCopyChatId()}
            style={styles.copyPill}
          >
            <MaterialIcons
              name="content-copy"
              size={20}
              style={styles.copyText}
            />
          </PressableScale>

          <PressableScale
            accessibilityRole="button"
            onPress={() => {
              safeHapticWarning();
              props.onPanicWipe();
            }}
            style={styles.panicBtn}
          >
            <MaterialIcons
              name="power-settings-new"
              size={20}
              style={styles.panicText}
            />
          </PressableScale>

          <PressableScale
            accessibilityRole="button"
            onPress={() => {
              props.onDisconnect();
            }}
            style={styles.discBtn}
          >
            <MaterialIcons name="logout" size={20} style={styles.discText} />
          </PressableScale>
        </View>

        <FlatList
          ref={(r) => {
            listRef.current = r;
          }}
          style={styles.list}
          data={merged}
          keyExtractor={(it) =>
            it.kind === "local" ? it.l.localId : it.m.messageId
          }
          renderItem={({ item }) => {
            if (item.kind === "local") {
              const l = item.l;
              return (
                <View
                  style={[
                    styles.msg,
                    styles.msgMine,
                    l.status === "failed" ? styles.msgFailed : null,
                  ]}
                >
                  <Text style={styles.msgMeta}>
                    You · {new Date(l.createdAt).toLocaleTimeString()} ·{" "}
                    {l.status === "pending"
                      ? "sending"
                      : l.status === "sent"
                        ? "sent"
                        : "failed"}
                  </Text>
                  <Text style={styles.msgBody}>{l.text}</Text>
                </View>
              );
            }

            const m = item.m;
            const mine = m.senderDeviceId === props.deviceId;
            const deletable = canDeleteMessage(m, props.deviceId);

            const cached = sessionStore.getPlaintextSync(m.messageId);

            return (
              <PressableScale
                accessibilityRole="button"
                onLongPress={
                  deletable
                    ? () => {
                        safeHapticSelection();

                        if (pendingDeleteId.current === m.messageId) {
                          pendingDeleteId.current = null;
                          if (pendingDeleteTimer.current) {
                            clearTimeout(pendingDeleteTimer.current);
                            pendingDeleteTimer.current = null;
                          }
                          LayoutAnimation.configureNext(
                            LayoutAnimation.Presets.easeInEaseOut,
                          );
                          void props.onDelete(m.messageId);
                          return;
                        }

                        pendingDeleteId.current = m.messageId;
                        setToast({
                          message: "Long-press again to delete",
                          kind: "info",
                        });

                        if (pendingDeleteTimer.current) {
                          clearTimeout(pendingDeleteTimer.current);
                        }
                        pendingDeleteTimer.current = setTimeout(() => {
                          pendingDeleteId.current = null;
                          pendingDeleteTimer.current = null;
                        }, 2500);
                      }
                    : undefined
                }
                style={[styles.msg, mine ? styles.msgMine : styles.msgOther]}
              >
                <Text style={styles.msgMeta}>
                  {mine ? "You" : "Them"} ·{" "}
                  {new Date(m.createdAt).toLocaleTimeString()}
                  {deletable ? " · hold to delete" : ""}
                </Text>

                <Text style={styles.msgBody}>
                  {cached ?? "Message content unavailable"}
                </Text>
              </PressableScale>
            );
          }}
          ListEmptyComponent={() => (
            <View style={styles.empty}>
              <Text style={styles.emptyTitle}>No messages yet</Text>

              <Text style={styles.emptySub}>
                BRNR chats are invite-only. Share your Chat ID to connect.
              </Text>

              <View style={styles.steps}>
                <Text style={styles.step}>
                  <Text style={styles.stepNum}>1.</Text> Tap{" "}
                  <Text style={styles.stepAccent}>
                    <MaterialIcons name="content-copy" />
                  </Text>{" "}
                  (top-right).
                </Text>
                <Text style={styles.step}>
                  <Text style={styles.stepNum}>2.</Text> Send the Chat ID to
                  someone you trust.
                </Text>
                <Text style={styles.step}>
                  <Text style={styles.stepNum}>3.</Text> They paste it on the
                  Start screen and tap{" "}
                  <Text style={styles.stepAccent}>Join</Text>.
                </Text>
              </View>
            </View>
          )}
          contentContainerStyle={{ paddingBottom: 12 }}
          onContentSizeChange={() => {
            listRef.current?.scrollToEnd({ animated: false });
          }}
        />

        {/* WhatsApp-style composer with line-snapped growth */}
        <View style={styles.composer}>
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
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: C.bg },
  root: { flex: 1, backgroundColor: C.bg, fontFamily: fonts.regular },

  header: {
    paddingHorizontal: 12,
    paddingTop: 8,
    paddingBottom: 10,
    borderBottomWidth: 1,
    borderBottomColor: C.border,
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    backgroundColor: C.bg,
    fontFamily: fonts.regular,
  },
  headerTopRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
  },
  h1: {
    fontSize: 20,
    fontWeight: "800",
    color: C.fg,
    fontFamily: fonts.bold,
  },
  sub2: {
    fontSize: 11,
    color: C.muted,
    maxWidth: 320,
    fontFamily: fonts.regular,
  },

  copyPill: {
    borderRadius: 999,
    backgroundColor: C.bg,
    borderWidth: 0,
    borderColor: C.border,
  },
  copyText: { color: C.fg, fontWeight: "900" },

  panicBtn: {
    paddingHorizontal: 6,
    paddingVertical: 4,
    backgroundColor: C.bg,
    borderRadius: 999,
  },
  panicText: { fontWeight: "900", color: C.danger },

  discBtn: {
    borderRadius: 999,
    backgroundColor: C.bg,
    borderWidth: 0,
    borderColor: C.border,
  },
  discText: { color: C.fg, fontWeight: "900" },

  list: {
    flex: 1,
    paddingHorizontal: 12,
    paddingTop: 10,
    backgroundColor: C.bg,
  },

  // UPDATED empty state styles (instructions)
  empty: {
    paddingTop: 44,
    paddingHorizontal: 16,
    alignItems: "center",
  },
  emptyTitle: {
    fontSize: 16,
    color: C.fg,
    fontWeight: "800",
    fontFamily: fonts.bold,
    textAlign: "center",
  },
  emptySub: {
    marginTop: 10,
    fontSize: 12,
    color: C.muted,
    textAlign: "center",
    lineHeight: 16,
    fontFamily: fonts.regular,
    maxWidth: 320,
  },
  steps: {
    marginTop: 14,
    width: "100%",
    maxWidth: 360,
    borderWidth: 1,
    borderColor: C.border,
    backgroundColor: C.panel,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  step: {
    fontSize: 12,
    color: C.fg,
    lineHeight: 18,
    fontFamily: fonts.regular,
    marginBottom: 6,
  },
  stepNum: {
    fontWeight: "800",
    fontFamily: fonts.bold,
    color: C.fg,
  },
  stepAccent: {
    fontWeight: "800",
    fontFamily: fonts.bold,
    color: C.fg,
  },
  emptyHint: {
    marginTop: 12,
    fontSize: 12,
    color: C.muted,
    textAlign: "center",
    fontFamily: fonts.regular,
  },
  emptyHintMono: {
    color: C.fg,
    fontWeight: "800",
    fontFamily: fonts.bold,
  },

  msg: {
    padding: 10,
    borderRadius: 12,
    marginBottom: 10,
    borderWidth: 1,
    maxWidth: "92%",
  },
  msgMine: {
    alignSelf: "flex-end",
    borderColor: C.border,
    backgroundColor: C.panel,
  },
  msgOther: {
    alignSelf: "flex-start",
    borderColor: C.border,
    backgroundColor: C.panel2,
  },
  msgFailed: { borderColor: C.danger },
  msgMeta: { fontSize: 12, color: C.muted, marginBottom: 6 },
  msgBody: { fontSize: 14, color: C.fg, fontWeight: "700" },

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
  waSendIcon: {
    color: C.bg,
    fontWeight: "900",
    fontSize: 18,
    lineHeight: 18,
  },

  // Kept (unused now, but harmless if you keep it)
  composerRow: {
    marginTop: 8,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  counter: { fontSize: 12, color: C.muted },
  sendBtn: {
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 12,
    backgroundColor: C.fg,
  },
  sendBtnDisabled: { opacity: 0.5 },
  sendText: { color: C.bg, fontWeight: "900" },
});
