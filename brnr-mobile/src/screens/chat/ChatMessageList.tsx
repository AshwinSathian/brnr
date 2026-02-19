import type { UUID } from "@brnr/contracts";
import { MessageBodyType } from "@brnr/contracts";
import { MaterialIcons } from "@expo/vector-icons";
import React, { useEffect, useRef } from "react";
import { FlatList, Platform, StyleSheet, Text, View } from "react-native";
import { PressableScale } from "../../components/PressableScale";
import { sessionStore } from "../../state/session";
import {
  IconHitSlop,
  IconSizes,
  ICON_TOUCH_TARGET,
} from "../../styles/icons";
import { Copy } from "../../styles/microcopy";
import { S } from "../../styles/spacing";
import { fonts, type MatrixColors } from "../../styles/theme";
import { T } from "../../styles/typography";
import { useAppTheme } from "../../theme/AppThemeContext";
import { ChatEmptyState } from "./ChatEmptyState";
import type { Row } from "./types";

type Props = Readonly<{
  rows: ReadonlyArray<Row>;
  deviceId: UUID;
  listPaddingBottom: number;
  onRequestDelete: (messageId: UUID) => void;
  onCopyChatId: () => void;
  onShareChatId: () => void;
  onCopyFailedMessage: (messageText: string) => void;
}>;

const GROUP_WINDOW_SEC = 60;

const TIME_FORMATTER = new Intl.DateTimeFormat([], {
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
});

type DecoratedRow = Readonly<{
  row: Row;
  groupStart: boolean;
  showLabel: boolean;
  showTimestamp: boolean;
  compact: boolean;
  timestampText: string;
}>;

function getCreatedAt(row: Row): string {
  return row.kind === "local" ? row.l.createdAt : row.m.createdAt;
}

function isMineRow(row: Row, deviceId: UUID): boolean {
  if (row.kind === "local") return true;
  return row.m.senderDeviceId === deviceId;
}

function formatTime(iso: string): string {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return "--:--";
  return TIME_FORMATTER.format(ms);
}

function canDeleteMessage(senderDeviceId: UUID, deviceId: UUID): boolean {
  return senderDeviceId === deviceId;
}

export function ChatMessageList(props: Props): React.ReactElement {
  const { colors: C } = useAppTheme();
  const styles = React.useMemo(() => createStyles(C), [C]);
  const listRef = useRef<FlatList<DecoratedRow> | null>(null);
  const decoratedRows = React.useMemo<ReadonlyArray<DecoratedRow>>(() => {
    const out: DecoratedRow[] = [];
    let prev: Row | null = null;
    let prevMs = Number.NaN;

    for (const row of props.rows) {
      const createdAt = getCreatedAt(row);
      const currentMs = Date.parse(createdAt);
      const mine = isMineRow(row, props.deviceId);

      let groupedWithPrev = false;
      if (prev && Number.isFinite(currentMs) && Number.isFinite(prevMs)) {
        const prevMine = isMineRow(prev, props.deviceId);
        const deltaSec = Math.abs(currentMs - prevMs) / 1000;
        groupedWithPrev = prevMine === mine && deltaSec <= GROUP_WINDOW_SEC;
      }

      const groupStart = !groupedWithPrev;
      const status = row.kind === "local" ? row.l.status : null;
      const needsMeta = status === "pending" || status === "failed";

      out.push({
        row,
        groupStart,
        showLabel: groupStart,
        showTimestamp: groupStart || needsMeta,
        compact: !groupStart,
        timestampText: formatTime(createdAt),
      });

      prev = row;
      prevMs = currentMs;
    }

    return out;
  }, [props.rows, props.deviceId]);

  useEffect(() => {
    if (decoratedRows.length === 0) return;
    requestAnimationFrame(() => {
      listRef.current?.scrollToEnd({ animated: false });
    });
  }, [decoratedRows.length]);

  return (
    <FlatList
      ref={(r) => {
        listRef.current = r;
      }}
      style={styles.list}
      contentContainerStyle={[styles.listContent, { paddingBottom: props.listPaddingBottom }]}
      data={decoratedRows}
      keyExtractor={(it) =>
        it.row.kind === "local" ? it.row.l.localId : it.row.m.messageId
      }
      keyboardShouldPersistTaps="handled"
      keyboardDismissMode={Platform.OS === "ios" ? "interactive" : "on-drag"}
      renderItem={({ item }) => {
        const row = item.row;
        if (row.kind === "local") {
          const l = row.l;
          const isFailed = l.status === "failed";
          const statusText =
            l.status === "pending"
              ? Copy.chat.sending
              : isFailed
                ? Copy.chat.failedToSend
                : null;

          return (
            <PressableScale
              accessibilityRole={isFailed ? "button" : undefined}
              accessibilityLabel={
                isFailed ? `${Copy.chat.failedToSend}. ${Copy.chat.tapToCopy}.` : undefined
              }
              accessibilityHint={isFailed ? "Copies this message text." : undefined}
              disabled={!isFailed}
              onPress={
                isFailed
                  ? () => {
                      props.onCopyFailedMessage(l.text);
                    }
                  : undefined
              }
              style={[
                styles.msg,
                styles.msgMine,
                item.compact ? styles.msgCompact : styles.msgSpaced,
                isFailed ? styles.msgFailed : null,
              ]}
            >
              {item.showLabel || item.showTimestamp || statusText ? (
                <Text style={styles.msgMeta}>
                  {item.showLabel ? "You" : null}
                  {item.showTimestamp
                    ? `${item.showLabel ? " · " : ""}${item.timestampText}`
                    : null}
                  {statusText
                    ? `${item.showLabel || item.showTimestamp ? " · " : ""}${statusText}`
                    : null}
                </Text>
              ) : null}
              <Text style={styles.msgBody}>{l.text}</Text>
              {isFailed ? (
                <View style={styles.failedHintRow}>
                  <MaterialIcons
                    name="error-outline"
                    size={IconSizes.sm}
                    color={C.danger}
                  />
                  <Text style={styles.failedHintText}>{Copy.chat.tapToCopy}</Text>
                </View>
              ) : null}
            </PressableScale>
          );
        }

        const m = row.m;
        const mine = m.senderDeviceId === props.deviceId;
        const deletable = canDeleteMessage(m.senderDeviceId, props.deviceId);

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
              item.compact ? styles.msgCompact : styles.msgSpaced,
            ]}
          >
            {deletable ? (
              <View style={styles.deleteButtonRow}>
                <PressableScale
                  accessibilityRole="button"
                  accessibilityLabel="Delete message"
                  accessibilityHint="Destructive action. Opens a confirmation before deleting."
                  hitSlop={IconHitSlop.comfortable}
                  onPress={() => {
                    props.onRequestDelete(m.messageId);
                  }}
                  style={styles.deleteButton}
                >
                  <MaterialIcons
                    name="delete-outline"
                    size={IconSizes.sm}
                    color={C.danger}
                  />
                  <Text style={styles.deleteButtonText}>Delete</Text>
                </PressableScale>
              </View>
            ) : null}

            {item.showLabel || item.showTimestamp ? (
              <Text style={styles.msgMeta}>
                {item.showLabel ? (mine ? "You" : "Them") : null}
                {item.showTimestamp
                  ? `${item.showLabel ? " · " : ""}${item.timestampText}`
                  : null}
              </Text>
            ) : null}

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
      ListEmptyComponent={() => (
        <ChatEmptyState
          onCopyChatId={props.onCopyChatId}
          onShareChatId={props.onShareChatId}
        />
      )}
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
    borderWidth: 1,
    maxWidth: "92%",
  },
  msgSpaced: {
    marginTop: 10,
  },
  msgCompact: {
    marginTop: 4,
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
  deleteButtonRow: {
    alignItems: "flex-end",
    marginBottom: S.S1,
  },
  deleteButton: {
    minHeight: ICON_TOUCH_TARGET,
    minWidth: ICON_TOUCH_TARGET,
    borderRadius: 999,
    paddingHorizontal: S.S3,
    paddingVertical: S.S2,
    borderWidth: 1,
    borderColor: C.danger,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: S.S1,
  },
  deleteButtonText: {
    ...T.metaStrong(C),
    color: C.danger,
  },
  msgFailed: { borderColor: C.danger },
  failedHintRow: {
    marginTop: 6,
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
  },
  failedHintText: {
    fontSize: 12,
    color: C.danger,
    fontFamily: fonts.regular,
  },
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
