import type { UUID } from "@brnr/contracts";
import { MessageBodyType } from "@brnr/contracts";
import { MaterialIcons } from "@expo/vector-icons";
import React, { useEffect, useRef } from "react";
import { FlatList, Platform, StyleSheet, Text, View } from "react-native";
import { PressableScale } from "../../components/PressableScale";
import { sessionStore } from "../../state/session";
import { fonts, type MatrixColors } from "../../styles/theme";
import { useAppTheme } from "../../theme/AppThemeContext";
import { ChatEmptyState } from "./ChatEmptyState";
import type { Row } from "./types";

type Props = Readonly<{
  rows: ReadonlyArray<Row>;
  deviceId: UUID;
  listPaddingBottom: number;
  onRequestDelete: (messageId: UUID) => void;
}>;

export function ChatMessageList(props: Props): React.ReactElement {
  const { colors: C } = useAppTheme();
  const styles = React.useMemo(() => createStyles(C), [C]);
  const listRef = useRef<FlatList<Row> | null>(null);

  useEffect(() => {
    if (props.rows.length === 0) return;
    requestAnimationFrame(() => {
      listRef.current?.scrollToEnd({ animated: false });
    });
  }, [props.rows.length]);

  return (
    <FlatList
      ref={(r) => {
        listRef.current = r;
      }}
      style={styles.list}
      contentContainerStyle={[styles.listContent, { paddingBottom: props.listPaddingBottom }]}
      data={props.rows}
      keyExtractor={(it) => (it.kind === "local" ? it.l.localId : it.m.messageId)}
      keyboardShouldPersistTaps="handled"
      keyboardDismissMode={Platform.OS === "ios" ? "interactive" : "on-drag"}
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
        const deletable = m.senderDeviceId === props.deviceId;

        const cached = sessionStore.getPlaintextSync(m.messageId);
        const fallback = m.bodyType === MessageBodyType.Plaintext ? m.body : undefined;

        return (
          <PressableScale
            accessibilityRole="button"
            onLongPress={
              deletable
                ? () => {
                    props.onRequestDelete(m.messageId);
                  }
                : undefined
            }
            style={[
              styles.msg,
              mine ? styles.msgMine : styles.msgOther,
              deletable ? styles.msgWithDelete : null,
            ]}
          >
            {deletable ? (
              <PressableScale
                accessibilityRole="button"
                accessibilityLabel="Delete this message"
                hitSlop={8}
                onPress={() => {
                  props.onRequestDelete(m.messageId);
                }}
                style={styles.deleteButton}
              >
                <MaterialIcons name="more-horiz" size={16} color={C.muted} />
              </PressableScale>
            ) : null}

            <Text style={styles.msgMeta}>
              {mine ? "You" : "Them"} · {new Date(m.createdAt).toLocaleTimeString([], {
                hour: "2-digit",
                minute: "2-digit",
              })}
            </Text>

            <Text style={styles.msgBody}>
              {cached ??
                fallback ??
                (m.bodyType === MessageBodyType.E2EEv1
                  ? "Encrypted message (waiting for keys...)"
                  : "Message content unavailable")}
            </Text>
          </PressableScale>
        );
      }}
      ListEmptyComponent={ChatEmptyState}
      onContentSizeChange={() => {
        listRef.current?.scrollToEnd({ animated: false });
      }}
    />
  );
}

function createStyles(C: MatrixColors): ReturnType<typeof StyleSheet.create> {
  return StyleSheet.create({
  list: {
    flex: 1,
    backgroundColor: C.bg,
  },
  listContent: {
    paddingHorizontal: 12,
    paddingTop: 10,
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
  msgWithDelete: {
    paddingRight: 30,
  },
  deleteButton: {
    position: "absolute",
    top: 6,
    right: 6,
    opacity: 0.6,
  },
  msgFailed: { borderColor: C.danger },
  msgMeta: {
    fontSize: 12,
    color: C.muted,
    marginBottom: 6,
    fontFamily: fonts.regular,
  },
  msgBody: {
    fontSize: 14,
    color: C.fg,
    fontWeight: "700",
    fontFamily: fonts.semibold,
  },
  });
}
