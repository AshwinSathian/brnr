import type { MessageEnvelope, UUID } from "@brnr/contracts";
import { MAX_MESSAGE_LEN } from "@brnr/contracts";
import React, { useMemo, useRef, useState } from "react";
import {
  FlatList,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { sessionStore } from "../state/session";

type Props = Readonly<{
  chatId: UUID;
  deviceId: UUID;
  connectionStatus: "disconnected" | "connecting" | "connected" | "error";
  messages: ReadonlyArray<MessageEnvelope>;
  onSend: (text: string) => Promise<string>; // returns clientMessageId
  onDelete: (messageId: UUID) => Promise<void>;
  onDisconnect: () => void;
  onPanicWipe: () => void;
}>;

type LocalPending = Readonly<{
  localId: string;
  createdAt: string;
  text: string;
  status: "pending" | "failed";
  clientMessageId?: string;
}>;

function canDeleteMessage(msg: MessageEnvelope, deviceId: UUID): boolean {
  return msg.senderDeviceId === deviceId;
}

function getClientMessageId(env: MessageEnvelope): string | null {
  const v = (env as any)?.clientMessageId;
  return typeof v === "string" && v.length > 0 ? v : null;
}

export function ChatScreen(props: Props): React.ReactElement {
  const [text, setText] = useState("");
  const [pending, setPending] = useState<ReadonlyArray<LocalPending>>([]);
  const pendingByLocalId = useRef(new Map<string, LocalPending>());

  const remaining = useMemo(() => MAX_MESSAGE_LEN - text.length, [text]);

  async function handleSend(): Promise<void> {
    const trimmed = text.trim();
    if (!trimmed) return;
    if (trimmed.length > MAX_MESSAGE_LEN) return;

    const localId = `local:${Date.now()}:${Math.random().toString(16).slice(2)}`;
    const createdAt = new Date().toISOString();

    setText("");

    const local: LocalPending = {
      localId,
      createdAt,
      text: trimmed,
      status: "pending",
    };
    pendingByLocalId.current.set(localId, local);
    setPending((p) => [local, ...p]);

    try {
      const clientMessageId = await props.onSend(trimmed);

      const updated: LocalPending = {
        ...local,
        clientMessageId,
        status: "pending",
      };
      pendingByLocalId.current.set(localId, updated);
      setPending((p) => p.map((x) => (x.localId === localId ? updated : x)));
    } catch {
      const failed: LocalPending = { ...local, status: "failed" };
      pendingByLocalId.current.set(localId, failed);
      setPending((p) => p.map((x) => (x.localId === localId ? failed : x)));
    }
  }

  async function retryPending(localId: string): Promise<void> {
    const item = pendingByLocalId.current.get(localId);
    if (!item) return;

    const next: LocalPending = { ...item, status: "pending" };
    pendingByLocalId.current.set(localId, next);
    setPending((p) => p.map((x) => (x.localId === localId ? next : x)));

    try {
      const clientMessageId = await props.onSend(item.text);
      const updated: LocalPending = {
        ...item,
        status: "pending",
        clientMessageId,
      };
      pendingByLocalId.current.set(localId, updated);
      setPending((p) => p.map((x) => (x.localId === localId ? updated : x)));
    } catch {
      const failed: LocalPending = { ...item, status: "failed" };
      pendingByLocalId.current.set(localId, failed);
      setPending((p) => p.map((x) => (x.localId === localId ? failed : x)));
    }
  }

  const merged = useMemo(() => {
    const snap = sessionStore.getSnapshot();
    const correlatedServerIds = new Set<string>();

    // Any server message with clientMessageId that matches a pending local one should suppress placeholder bubble.
    const localByClientId = new Map<string, LocalPending>();
    for (const l of pending) {
      if (l.clientMessageId) localByClientId.set(l.clientMessageId, l);
    }

    const serverItems = props.messages
      .slice()
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
      .map((m) => {
        const cid = getClientMessageId(m);
        if (cid) {
          const sid = snap.clientIdToServerId.get(cid);
          if (sid) correlatedServerIds.add(sid);
        }
        return { kind: "server" as const, m };
      });

    const localItems = pending
      .slice()
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .map((l) => ({ kind: "local" as const, l }));

    // Filter server messages that correspond to a local pending bubble (by clientMessageId map if present).
    const filteredServer = serverItems.filter((it) => {
      const cid = getClientMessageId(it.m);
      if (!cid) return true;
      return !localByClientId.has(cid);
    });

    return [...localItems, ...filteredServer];
  }, [pending, props.messages]);

  return (
    <KeyboardAvoidingView
      style={styles.root}
      behavior={Platform.OS === "ios" ? "padding" : undefined}
    >
      <View style={styles.header}>
        <View style={{ flex: 1 }}>
          <Text style={styles.h1}>Chat</Text>
          <Text style={styles.sub}>Status: {props.connectionStatus}</Text>
        </View>

        <Pressable onPress={props.onPanicWipe} style={styles.panicBtn}>
          <Text style={styles.panicText}>Panic</Text>
        </Pressable>

        <Pressable onPress={props.onDisconnect} style={styles.discBtn}>
          <Text style={styles.discText}>Disconnect</Text>
        </Pressable>
      </View>

      <FlatList
        style={styles.list}
        data={merged}
        keyExtractor={(it) =>
          it.kind === "local" ? it.l.localId : it.m.messageId
        }
        renderItem={({ item }) => {
          if (item.kind === "local") {
            const l = item.l;
            return (
              <Pressable
                onLongPress={
                  l.status === "failed"
                    ? () => retryPending(l.localId)
                    : undefined
                }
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
                    : "failed (hold to retry)"}
                </Text>
                <Text style={styles.msgBody}>{l.text}</Text>
              </Pressable>
            );
          }

          const m = item.m;
          const mine = m.senderDeviceId === props.deviceId;
          const deletable = canDeleteMessage(m, props.deviceId);

          return (
            <Pressable
              onLongPress={
                deletable ? () => props.onDelete(m.messageId) : undefined
              }
              style={[styles.msg, mine ? styles.msgMine : styles.msgOther]}
            >
              <Text style={styles.msgMeta}>
                {mine ? "You" : "Them"} ·{" "}
                {new Date(m.createdAt).toLocaleTimeString()}
                {deletable ? " · hold to delete" : ""}
              </Text>

              <Text style={styles.msgBody}>Encrypted message</Text>
            </Pressable>
          );
        }}
        contentContainerStyle={{ paddingBottom: 12 }}
      />

      <View style={styles.composer}>
        <TextInput
          value={text}
          onChangeText={(t) => setText(t.slice(0, MAX_MESSAGE_LEN))}
          placeholder="Type (max 160)"
          placeholderTextColor={THEME.muted}
          autoCorrect={false}
          autoCapitalize="none"
          style={styles.input}
        />
        <View style={styles.composerRow}>
          <Text
            style={[styles.counter, remaining < 0 ? styles.counterBad : null]}
          >
            {remaining}
          </Text>
          <Pressable
            onPress={handleSend}
            disabled={text.trim().length === 0}
            style={[
              styles.sendBtn,
              text.trim().length === 0 ? styles.sendBtnDisabled : null,
            ]}
          >
            <Text style={styles.sendText}>Send</Text>
          </Pressable>
        </View>
      </View>
    </KeyboardAvoidingView>
  );
}

const THEME = {
  bg: "#000000",
  fg: "#B6FF00",
  muted: "#5B7A2B",
  border: "#173A14",
  panel: "#070B07",
  panel2: "#050805",
  danger: "#FF3B30",
} as const;

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: THEME.bg },
  header: {
    paddingTop: 12,
    paddingHorizontal: 12,
    paddingBottom: 10,
    borderBottomWidth: 1,
    borderBottomColor: THEME.border,
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    backgroundColor: THEME.bg,
  },
  h1: { fontSize: 20, fontWeight: "800", color: THEME.fg },
  sub: { fontSize: 12, color: THEME.muted, marginTop: 2 },
  panicBtn: {
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderRadius: 12,
    backgroundColor: THEME.danger,
  },
  panicText: { color: THEME.bg, fontWeight: "900" },
  discBtn: {
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderRadius: 12,
    backgroundColor: THEME.panel,
  },
  discText: { color: THEME.fg, fontWeight: "900" },
  list: {
    flex: 1,
    paddingHorizontal: 12,
    paddingTop: 10,
    backgroundColor: THEME.bg,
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
    borderColor: THEME.border,
    backgroundColor: THEME.panel,
  },
  msgOther: {
    alignSelf: "flex-start",
    borderColor: THEME.border,
    backgroundColor: THEME.panel2,
  },
  msgFailed: { borderColor: THEME.danger },
  msgMeta: { fontSize: 12, color: THEME.muted, marginBottom: 6 },
  msgBody: { fontSize: 14, color: THEME.fg, fontWeight: "700" },
  composer: {
    borderTopWidth: 1,
    borderTopColor: THEME.border,
    padding: 12,
    backgroundColor: THEME.bg,
  },
  input: {
    borderWidth: 1,
    borderColor: THEME.border,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 16,
    backgroundColor: THEME.panel,
    color: THEME.fg,
  },
  composerRow: {
    marginTop: 8,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  counter: { fontSize: 12, color: THEME.muted },
  counterBad: { color: THEME.danger },
  sendBtn: {
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 12,
    backgroundColor: THEME.fg,
  },
  sendBtnDisabled: { opacity: 0.5 },
  sendText: { color: THEME.bg, fontWeight: "900" },
});
