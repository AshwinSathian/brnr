import type { UUID } from "@brnr/contracts";
import { MessageBodyType } from "@brnr/contracts";
import { MaterialIcons } from "@expo/vector-icons";
import React, { useCallback, useEffect, useRef } from "react";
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

type RowCellProps = Readonly<{
  item: DecoratedRow;
  deviceId: UUID;
  dangerColor: string;
  styles: ReturnType<typeof createStyles>;
  onRequestDelete: (messageId: UUID) => void;
  onCopyFailedMessage: (messageText: string) => void;
}>;

const ChatMessageRow = React.memo(
  function ChatMessageRow(props: RowCellProps): React.ReactElement {
    const row = props.item.row;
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
          onPress={isFailed ? () => props.onCopyFailedMessage(l.text) : undefined}
          style={[
            props.styles.msg,
            props.styles.msgMine,
            props.item.compact ? props.styles.msgCompact : props.styles.msgSpaced,
            isFailed ? props.styles.msgFailed : null,
          ]}
        >
          {props.item.showLabel || props.item.showTimestamp || statusText ? (
            <Text style={props.styles.msgMeta}>
              {props.item.showLabel ? "You" : null}
              {props.item.showTimestamp
                ? `${props.item.showLabel ? " · " : ""}${props.item.timestampText}`
                : null}
              {statusText
                ? `${props.item.showLabel || props.item.showTimestamp ? " · " : ""}${statusText}`
                : null}
            </Text>
          ) : null}
          <Text
            style={props.styles.msgBody}
            lineBreakStrategyIOS="push-out"
            android_hyphenationFrequency="normal"
          >
            {l.text}
          </Text>
          {isFailed ? (
            <View style={props.styles.failedHintRow}>
              <MaterialIcons
                name="error-outline"
                size={IconSizes.sm}
                color={props.dangerColor}
              />
              <Text style={props.styles.failedHintText}>{Copy.chat.tapToCopy}</Text>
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
        onLongPress={deletable ? () => props.onRequestDelete(m.messageId) : undefined}
        style={[
          props.styles.msg,
          mine ? props.styles.msgMine : props.styles.msgOther,
          props.item.compact ? props.styles.msgCompact : props.styles.msgSpaced,
        ]}
      >
        {deletable ? (
          <View style={props.styles.deleteButtonRow}>
            <PressableScale
              accessibilityRole="button"
              accessibilityLabel="Delete message"
              accessibilityHint="Destructive action. Opens a confirmation before deleting."
              hitSlop={IconHitSlop.comfortable}
              onPress={() => props.onRequestDelete(m.messageId)}
              style={props.styles.deleteButton}
            >
              <MaterialIcons
                name="delete-outline"
                size={IconSizes.sm}
                color={props.dangerColor}
              />
              <Text style={props.styles.deleteButtonText}>Delete</Text>
            </PressableScale>
          </View>
        ) : null}

        {props.item.showLabel || props.item.showTimestamp ? (
          <Text style={props.styles.msgMeta}>
            {props.item.showLabel ? (mine ? "You" : "Them") : null}
            {props.item.showTimestamp
              ? `${props.item.showLabel ? " · " : ""}${props.item.timestampText}`
              : null}
          </Text>
        ) : null}

        <Text
          style={props.styles.msgBody}
          lineBreakStrategyIOS="push-out"
          android_hyphenationFrequency="normal"
        >
          {cached ??
            fallback ??
            (m.bodyType === MessageBodyType.E2EEv1
              ? "Encrypted message (waiting for keys...)"
              : "Message content unavailable")}
        </Text>
      </PressableScale>
    );
  },
  (prev, next) =>
    prev.item === next.item &&
    prev.deviceId === next.deviceId &&
    prev.dangerColor === next.dangerColor &&
    prev.styles === next.styles &&
    prev.onRequestDelete === next.onRequestDelete &&
    prev.onCopyFailedMessage === next.onCopyFailedMessage,
);

export function ChatMessageList(props: Props): React.ReactElement {
  const { colors: C } = useAppTheme();
  const styles = React.useMemo(() => createStyles(C), [C]);
  const listRef = useRef<FlatList<DecoratedRow> | null>(null);
  const onRequestDeleteRef = useRef(props.onRequestDelete);
  const onCopyFailedMessageRef = useRef(props.onCopyFailedMessage);

  useEffect(() => {
    onRequestDeleteRef.current = props.onRequestDelete;
  }, [props.onRequestDelete]);

  useEffect(() => {
    onCopyFailedMessageRef.current = props.onCopyFailedMessage;
  }, [props.onCopyFailedMessage]);

  const stableOnRequestDelete = useCallback((messageId: UUID) => {
    onRequestDeleteRef.current(messageId);
  }, []);

  const stableOnCopyFailedMessage = useCallback((messageText: string) => {
    onCopyFailedMessageRef.current(messageText);
  }, []);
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

  const keyExtractor = useCallback((item: DecoratedRow): string => {
    return item.row.kind === "local" ? item.row.l.localId : item.row.m.messageId;
  }, []);

  const renderItem = useCallback(
    ({ item }: { item: DecoratedRow }) => {
      return (
        <ChatMessageRow
          item={item}
          deviceId={props.deviceId}
          dangerColor={C.danger}
          styles={styles}
          onRequestDelete={stableOnRequestDelete}
          onCopyFailedMessage={stableOnCopyFailedMessage}
        />
      );
    },
    [C.danger, props.deviceId, stableOnCopyFailedMessage, stableOnRequestDelete, styles],
  );

  const onContentSizeChange = useCallback(() => {
    listRef.current?.scrollToEnd({ animated: false });
  }, []);

  const renderEmpty = useCallback(
    () => (
      <ChatEmptyState
        onCopyChatId={props.onCopyChatId}
        onShareChatId={props.onShareChatId}
      />
    ),
    [props.onCopyChatId, props.onShareChatId],
  );

  return (
    <FlatList
      ref={(r) => {
        listRef.current = r;
      }}
      style={styles.list}
      contentContainerStyle={[styles.listContent, { paddingBottom: props.listPaddingBottom }]}
      data={decoratedRows}
      keyExtractor={keyExtractor}
      keyboardShouldPersistTaps="handled"
      keyboardDismissMode={Platform.OS === "ios" ? "interactive" : "on-drag"}
      renderItem={renderItem}
      ListEmptyComponent={renderEmpty}
      onContentSizeChange={onContentSizeChange}
      initialNumToRender={16}
      maxToRenderPerBatch={24}
      updateCellsBatchingPeriod={16}
      windowSize={9}
      removeClippedSubviews={Platform.OS === "android"}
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
    minWidth: 0,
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
    flexShrink: 1,
  },
  msgBody: {
    fontSize: 14,
    color: C.fg,
    fontWeight: "700",
    fontFamily: fonts.semibold,
    lineHeight: 20,
    flexShrink: 1,
    textTransform: "none",
  },
  });
}
