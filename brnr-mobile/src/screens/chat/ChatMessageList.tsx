import type { UUID } from "@brnr/contracts";
import { MessageBodyType, parseBrnrMediaBody } from "@brnr/contracts";
import { MediaMessageBubble } from "../../components/MediaMessageBubble";
import { MaterialIcons } from "@expo/vector-icons";
import { FlashList, type FlashListRef } from "@shopify/flash-list";
import { LinearGradient } from "expo-linear-gradient";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
    ActionSheetIOS,
    Animated,
    Easing,
    Modal,
    Platform,
    Pressable,
    StyleSheet,
    Text,
    View, type NativeScrollEvent,
    type NativeSyntheticEvent
} from "react-native";
import { GlassCard } from "../../components/GlassCard";
import { PressableScale } from "../../components/PressableScale";
import { useReduceMotion } from "../../hooks/useReduceMotion";
import { sessionStore } from "../../state/session";
import { A11Y, buildMessageA11yLabel } from "../../styles/accessibility";
import { IconSizes } from "../../styles/icons";
import { Copy } from "../../styles/microcopy";
import { getDuration, MotionCurves, MotionDurations } from "../../styles/motion";
import { rf, rs } from "../../styles/scale";
import { SR } from "../../styles/spacing";
import { fonts, R, type MatrixColors } from "../../styles/theme";
import type { SemanticTokens } from "../../styles/tokens";
import { T } from "../../styles/typography";
import { useAppTheme } from "../../theme/AppThemeContext";
import { ChatEmptyState } from "./ChatEmptyState";
import type { Row } from "./types";

type Props = Readonly<{
  rows: ReadonlyArray<Row>;
  deviceId: UUID;
  chatId: string;
  listPaddingBottom: number;
  decryptionFailedIds: ReadonlySet<string>;
  burnedIds: ReadonlySet<string>;
  /** The messageId of the most recent message the peer has confirmed seeing. */
  peerSeenMessageId: string | null;
  onRequestDelete: (messageId: UUID) => void;
  onSendReadReceipt?: (messageId: string) => void;
  onShareChatId: () => void;
  onCopyChatId: () => void;
  onCopyFailedMessage: (messageText: string) => void;
  onShowMessageInfo: (messageInfo: string) => void;
}>;

const GROUP_WINDOW_SEC = 60;
const NEAR_BOTTOM_THRESHOLD_PX = rs(96);
const LIST_EDGE_GAP = rs(10);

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
  showSeenIndicator: boolean;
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
  decryptionFailedIds: ReadonlySet<string>;
  burnedIds: ReadonlySet<string>;
  styles: ReturnType<typeof createStyles>;
  failedBadgeColor: string;
  failedHintColor: string;
  sentGradient: readonly [string, string];
  onOpenActions: (
    payload: Readonly<{
      messageId: UUID | null;
      messageText: string;
      infoText: string;
      deletable: boolean;
    }>,
  ) => void;
  onCopyFailedMessage: (messageText: string) => void;
}>;

type ActionKey = "copy" | "delete" | "info" | "cancel";
type AndroidActionOption = Readonly<{
  key: ActionKey;
  label: string;
  destructive?: boolean;
}>;

const ACTION_COPY: ActionKey = "copy";
const ACTION_DELETE: ActionKey = "delete";
const ACTION_INFO: ActionKey = "info";
const ACTION_CANCEL: ActionKey = "cancel";

const ACTION_LABELS: Readonly<Record<ActionKey, string>> = {
  copy: Copy.sheets.messageActions.copy,
  delete: Copy.sheets.messageActions.delete,
  info: Copy.sheets.messageActions.info,
  cancel: Copy.sheets.messageActions.cancel,
};

const ChatMessageRow = React.memo(
  function ChatMessageRow(props: RowCellProps): React.ReactElement {
    const row = props.item.row;
    if (row.kind === "local") {
      const l = row.l;
      const isFailed = l.status === "failed";
      const canOpenActions = Boolean(isFailed);
      const statusText =
        l.status === "pending"
          ? Copy.chat.sending
          : isFailed
            ? Copy.chat.failedToSend
            : null;
      const localText = l.text;
      const handlePress = isFailed ? () => props.onCopyFailedMessage(localText) : undefined;
      const handleLongPress = canOpenActions
        ? () => {
            props.onOpenActions({
              messageId: null,
              messageText: localText,
              infoText: Copy.chat.localMessageInfo(
                l.status,
                props.item.timestampText,
              ),
              deletable: false,
            });
          }
        : undefined;

      const localMeta = (props.item.showLabel || props.item.showTimestamp || statusText || isFailed) ? (
        <View style={props.styles.metaRow}>
          <Text style={[props.styles.msgMeta, !isFailed && props.styles.msgMetaOnGradient]}>
            {props.item.showLabel ? Copy.chat.senderYou : null}
            {props.item.showTimestamp
              ? `${props.item.showLabel ? " · " : ""}${props.item.timestampText}`
              : null}
            {statusText
              ? `${props.item.showLabel || props.item.showTimestamp ? " · " : ""}${statusText}`
              : null}
          </Text>
          {isFailed ? (
            <View style={props.styles.failedBadge}>
              <MaterialIcons
                name="warning-amber"
                size={IconSizes.sm}
                color={props.failedBadgeColor}
              />
              <Text style={props.styles.failedBadgeText}>
                {Copy.chat.failedBadge}
              </Text>
            </View>
          ) : null}
        </View>
      ) : null;

      return (
        <PressableScale
          accessible
          accessibilityRole={isFailed || canOpenActions ? "button" : undefined}
          accessibilityLabel={buildMessageA11yLabel({
            sender: Copy.chat.senderYou,
            messageText: localText,
            timestampText: props.item.timestampText,
            statusText:
              statusText ?? (isFailed ? Copy.chat.failedToSend : Copy.chat.statusSent),
          })}
          accessibilityHint={
            isFailed
              ? A11Y.hints.failedMessage
              : canOpenActions
                ? A11Y.hints.failedMessageActions
                : undefined
          }
          disabled={!isFailed && !canOpenActions}
          onPress={handlePress}
          onLongPress={handleLongPress}
          style={[
            props.styles.msgWrapper,
            props.styles.msgWrapperMine,
            props.item.compact ? props.styles.msgCompact : props.styles.msgSpaced,
          ]}
        >
          {isFailed ? (
            <View style={[props.styles.msgBubble, props.styles.msgFailed]}>
              {localMeta}
              <Text style={props.styles.msgBody} lineBreakStrategyIOS="push-out" android_hyphenationFrequency="normal">
                {l.text}
              </Text>
              <View style={props.styles.failedHintRow}>
                <MaterialIcons name="content-copy" size={IconSizes.sm} color={props.failedHintColor} />
                <Text style={props.styles.failedHintText}>{Copy.chat.tapToCopy}</Text>
              </View>
            </View>
          ) : (
            <LinearGradient
              colors={props.sentGradient}
              start={{ x: 0, y: 0 }}
              end={{ x: 1, y: 1 }}
              style={[props.styles.msgBubble, props.styles.msgBubbleSent]}
            >
              {localMeta}
              <Text
                style={[props.styles.msgBody, props.styles.msgBodyOnGradient]}
                lineBreakStrategyIOS="push-out"
                android_hyphenationFrequency="normal"
              >
                {l.text}
              </Text>
            </LinearGradient>
          )}
        </PressableScale>
      );
    }

    const m = row.m;
    const mine = m.senderDeviceId === props.deviceId;
    const deletable = canDeleteMessage(m.senderDeviceId, props.deviceId);
    const cached = sessionStore.getPlaintextSync(m.messageId);
    const fallback = m.bodyType === MessageBodyType.Plaintext ? m.body : undefined;
    const decryptFailed = props.decryptionFailedIds.has(m.messageId);
    const burned = props.burnedIds.has(m.messageId);
    const messageText =
      burned
        ? Copy.chat.openedAndBurned
        : cached ??
          fallback ??
          (decryptFailed
            ? Copy.chat.decryptionFailed
            : m.bodyType === MessageBodyType.E2EEv2
              ? Copy.chat.encryptedWaitingForKeys
              : Copy.chat.contentUnavailable);

    const serverMeta = (props.item.showLabel || props.item.showTimestamp) ? (
      <Text style={[props.styles.msgMeta, mine && props.styles.msgMetaOnGradient]}>
        {props.item.showLabel
          ? mine
            ? Copy.chat.senderYou
            : Copy.chat.senderThem
          : null}
        {props.item.showTimestamp
          ? `${props.item.showLabel ? " · " : ""}${props.item.timestampText}`
          : null}
      </Text>
    ) : null;

    const mediaPayload = !burned && !decryptFailed ? parseBrnrMediaBody(messageText) : null;
    const bodyText = mediaPayload ? (
      <MediaMessageBubble payload={mediaPayload._brnrMedia} mine={mine} />
    ) : (
      <Text
        style={[props.styles.msgBody, mine && props.styles.msgBodyOnGradient]}
        lineBreakStrategyIOS="push-out"
        android_hyphenationFrequency="normal"
      >
        {messageText}
      </Text>
    );

    return (
      <PressableScale
        accessible
        accessibilityRole="button"
        accessibilityLabel={buildMessageA11yLabel({
          sender: mine ? Copy.chat.senderYou : Copy.chat.senderThem,
          messageText,
          timestampText: props.item.timestampText,
          statusText: mine ? Copy.chat.statusSent : Copy.chat.statusReceived,
        })}
        accessibilityHint={A11Y.hints.messageActions}
        onLongPress={() => {
          props.onOpenActions({
            messageId: m.messageId,
            messageText,
            infoText: Copy.chat.serverMessageInfo(
              mine ? Copy.chat.statusSent : Copy.chat.statusReceived,
              props.item.timestampText,
            ),
            deletable,
          });
        }}
        style={[
          props.styles.msgWrapper,
          mine ? props.styles.msgWrapperMine : props.styles.msgWrapperOther,
          props.item.compact ? props.styles.msgCompact : props.styles.msgSpaced,
        ]}
      >
        {mine ? (
          <LinearGradient
            colors={props.sentGradient}
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 1 }}
            style={[props.styles.msgBubble, props.styles.msgBubbleSent]}
          >
            {serverMeta}
            {bodyText}
          </LinearGradient>
        ) : (
          <View style={[props.styles.msgBubble, props.styles.msgOther]}>
            {serverMeta}
            {bodyText}
          </View>
        )}
      </PressableScale>
    );
  },
  (prev, next) =>
    prev.item === next.item &&
    prev.deviceId === next.deviceId &&
    prev.decryptionFailedIds === next.decryptionFailedIds &&
    prev.burnedIds === next.burnedIds &&
    prev.styles === next.styles &&
    prev.onOpenActions === next.onOpenActions &&
    prev.onCopyFailedMessage === next.onCopyFailedMessage,
);

// ---------------------------------------------------------------------------
// AnimatedMessageRow — entrance animation wrapper
// Plays a 160ms fade + 8px slide-up when mounted.
// History messages (keys present at first render) are skipped via seenKeysRef.
// ---------------------------------------------------------------------------
type AnimatedMessageRowProps = Readonly<{
  rowKey: string;
  seenKeysRef: React.MutableRefObject<Set<string>>;
  reduceMotion: boolean;
  children: React.ReactNode;
}>;

function AnimatedMessageRow(props: AnimatedMessageRowProps): React.ReactElement {
  const { rowKey, seenKeysRef, reduceMotion, children } = props;
  // Skip animation for messages that were already present on first render
  const skip = seenKeysRef.current.has(rowKey) || reduceMotion;
  const opacity = useRef(new Animated.Value(skip ? 1 : 0)).current;
  const translateY = useRef(new Animated.Value(skip ? 0 : 8)).current;

  useEffect(() => {
    if (skip) return;
    Animated.parallel([
      Animated.timing(opacity, {
        toValue: 1,
        duration: 160,
        easing: Easing.out(Easing.quad),
        useNativeDriver: true,
      }),
      Animated.timing(translateY, {
        toValue: 0,
        duration: 160,
        easing: Easing.out(Easing.quad),
        useNativeDriver: true,
      }),
    ]).start();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (skip) {
    return <>{children}</>;
  }

  return (
    <Animated.View style={{ opacity, transform: [{ translateY }] }}>
      {children}
    </Animated.View>
  );
}

// ---------------------------------------------------------------------------

function ChatMessageListImpl(props: Props): React.ReactElement {
  const { colors: C, tokens } = useAppTheme();
  const { reduceMotion } = useReduceMotion();
  const styles = React.useMemo(() => createStyles(C, tokens), [C, tokens]);
  const listRef = useRef<FlashListRef<DecoratedRow> | null>(null);
  const onSendReadReceiptRef = useRef(props.onSendReadReceipt);
  useEffect(() => { onSendReadReceiptRef.current = props.onSendReadReceipt; }, [props.onSendReadReceipt]);
  // Tracks keys present at first render — those skip entrance animation
  const seenKeysRef = useRef<Set<string>>(new Set<string>());
  const initialKeysSeededRef = useRef(false);
  const onRequestDeleteRef = useRef(props.onRequestDelete);
  const onCopyFailedMessageRef = useRef(props.onCopyFailedMessage);
  const onShowMessageInfoRef = useRef(props.onShowMessageInfo);
  const [androidMenuVisible, setAndroidMenuVisible] = useState(false);
  const [androidActionOptions, setAndroidActionOptions] = useState<ReadonlyArray<AndroidActionOption>>(
    [],
  );
  const [androidActionPayload, setAndroidActionPayload] = useState<
    Readonly<{
      messageId: UUID | null;
      messageText: string;
      infoText: string;
      deletable: boolean;
    }> | null
  >(null);
  const androidMenuAnim = useRef(new Animated.Value(0)).current;
  const [isNearBottom, setIsNearBottom] = useState(true);
  const [showJumpToLatest, setShowJumpToLatest] = useState(false);

  useEffect(() => {
    onRequestDeleteRef.current = props.onRequestDelete;
  }, [props.onRequestDelete]);

  useEffect(() => {
    onCopyFailedMessageRef.current = props.onCopyFailedMessage;
  }, [props.onCopyFailedMessage]);
  useEffect(() => {
    onShowMessageInfoRef.current = props.onShowMessageInfo;
  }, [props.onShowMessageInfo]);

  const stableOnCopyFailedMessage = useCallback((messageText: string) => {
    onCopyFailedMessageRef.current(messageText);
  }, []);

  // Seed seenKeysRef once with the initial history batch so they skip animation
  if (!initialKeysSeededRef.current && props.rows.length > 0) {
    initialKeysSeededRef.current = true;
    for (const row of props.rows) {
      const key = row.kind === "local" ? row.l.localId : row.m.messageId;
      seenKeysRef.current.add(key);
    }
  }

  const runAction = useCallback(
    (
      action: ActionKey,
      payload: Readonly<{ messageId: UUID | null; messageText: string; infoText: string }>,
    ) => {
      if (action === ACTION_COPY) {
        onCopyFailedMessageRef.current(payload.messageText);
        return;
      }
      if (action === ACTION_INFO) {
        onShowMessageInfoRef.current(payload.infoText);
        return;
      }
      if (action === ACTION_DELETE && payload.messageId) {
        onRequestDeleteRef.current(payload.messageId);
      }
    },
    [],
  );

  const closeAndroidActionMenu = useCallback(() => {
    if (reduceMotion) {
      setAndroidMenuVisible(false);
      setAndroidActionOptions([]);
      setAndroidActionPayload(null);
      return;
    }
    Animated.timing(androidMenuAnim, {
      toValue: 0,
      duration: getDuration(MotionDurations.fast, reduceMotion),
      easing: MotionCurves.inOut,
      useNativeDriver: true,
    }).start(() => {
      setAndroidMenuVisible(false);
      setAndroidActionOptions([]);
      setAndroidActionPayload(null);
    });
  }, [androidMenuAnim, reduceMotion]);

  const openActionMenu = useCallback(
    (
      payload: Readonly<{
        messageId: UUID | null;
        messageText: string;
        infoText: string;
        deletable: boolean;
      }>,
    ) => {
      const options: AndroidActionOption[] = [
        { key: ACTION_COPY, label: ACTION_LABELS[ACTION_COPY] },
        { key: ACTION_INFO, label: ACTION_LABELS[ACTION_INFO] },
      ];
      if (payload.deletable && payload.messageId) {
        options.push({
          key: ACTION_DELETE,
          label: ACTION_LABELS[ACTION_DELETE],
          destructive: true,
        });
      }
      options.push({ key: ACTION_CANCEL, label: ACTION_LABELS[ACTION_CANCEL] });

      if (Platform.OS === "ios") {
        const labels = options.map((x) => x.label);
        const cancelButtonIndex = options.findIndex((x) => x.key === ACTION_CANCEL);
        const destructiveButtonIndex = options.findIndex((x) => x.destructive === true);
        ActionSheetIOS.showActionSheetWithOptions(
          {
            options: labels,
            cancelButtonIndex,
            destructiveButtonIndex:
              destructiveButtonIndex >= 0 ? destructiveButtonIndex : undefined,
            userInterfaceStyle: undefined,
          },
          (selectedIndex: number) => {
            const selected = options[selectedIndex];
            if (!selected || selected.key === ACTION_CANCEL) return;
            runAction(selected.key, payload);
          },
        );
        return;
      }

      setAndroidActionPayload(payload);
      setAndroidActionOptions(options);
      setAndroidMenuVisible(true);
      androidMenuAnim.stopAnimation();
      if (reduceMotion) {
        androidMenuAnim.setValue(1);
        return;
      }
      androidMenuAnim.setValue(0);
      Animated.timing(androidMenuAnim, {
        toValue: 1,
        duration: getDuration(MotionDurations.standard, reduceMotion),
        easing: MotionCurves.out,
        useNativeDriver: true,
      }).start();
    },
    [androidMenuAnim, reduceMotion, runAction],
  );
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
      const rowId = row.kind === "local" ? null : row.m.messageId;

      out.push({
        row,
        groupStart,
        showLabel: groupStart,
        showTimestamp: groupStart || needsMeta,
        compact: !groupStart,
        timestampText: formatTime(createdAt),
        showSeenIndicator:
          props.peerSeenMessageId !== null &&
          mine &&
          rowId === props.peerSeenMessageId,
      });

      prev = row;
      prevMs = currentMs;
    }

    return out;
  }, [props.rows, props.deviceId, props.peerSeenMessageId]);

  const keyExtractor = useCallback((item: DecoratedRow): string => {
    return item.row.kind === "local" ? item.row.l.localId : item.row.m.messageId;
  }, []);

  const newestRowKey = useMemo(() => {
    const newestRow = decoratedRows[decoratedRows.length - 1];
    return newestRow ? keyExtractor(newestRow) : null;
  }, [decoratedRows, keyExtractor]);
  const previousNewestRowKeyRef = useRef<string | null>(null);

  const scrollToLatest = useCallback((animated: boolean): void => {
    listRef.current?.scrollToEnd({ animated });
  }, []);

  useEffect(() => {
    if (!newestRowKey) {
      previousNewestRowKeyRef.current = null;
      setShowJumpToLatest(false);
      return;
    }

    const previous = previousNewestRowKeyRef.current;
    previousNewestRowKeyRef.current = newestRowKey;
    if (previous === null) {
      // Double rAF: first tick commits the new rows, second tick lets FlatList
      // measure the added content before we ask it to scroll to the end.
      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          scrollToLatest(false);
        });
      });
      setShowJumpToLatest(false);
      return;
    }

    if (previous === newestRowKey) return;
    if (isNearBottom) {
      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          scrollToLatest(true);
        });
      });
      setShowJumpToLatest(false);
      return;
    }
    setShowJumpToLatest(true);
  }, [isNearBottom, newestRowKey, scrollToLatest]);

  // Send read receipt when the newest incoming message is visible near bottom
  const newestIncomingMessageId = useMemo(() => {
    for (let i = decoratedRows.length - 1; i >= 0; i--) {
      const dr = decoratedRows[i];
      if (dr && dr.row.kind === "server" && !isMineRow(dr.row, props.deviceId)) {
        return dr.row.m.messageId;
      }
    }
    return null;
  }, [decoratedRows, props.deviceId]);

  useEffect(() => {
    if (isNearBottom && newestIncomingMessageId) {
      onSendReadReceiptRef.current?.(newestIncomingMessageId);
    }
  }, [isNearBottom, newestIncomingMessageId]);

  const renderItem = useCallback(
    ({ item }: { item: DecoratedRow }) => {
      const rowKey = item.row.kind === "local" ? item.row.l.localId : item.row.m.messageId;
      return (
        <AnimatedMessageRow
          rowKey={rowKey}
          seenKeysRef={seenKeysRef}
          reduceMotion={reduceMotion}
        >
          <ChatMessageRow
            item={item}
            deviceId={props.deviceId}
            decryptionFailedIds={props.decryptionFailedIds}
            burnedIds={props.burnedIds}
            styles={styles}
            failedBadgeColor={tokens.textSecondary}
            failedHintColor={tokens.textMuted}
            sentGradient={tokens.gradientSent}
            onOpenActions={openActionMenu}
            onCopyFailedMessage={stableOnCopyFailedMessage}
          />
          {item.showSeenIndicator ? (
            <Text style={styles.seenLabel}>{Copy.chat.statusSeen}</Text>
          ) : null}
        </AnimatedMessageRow>
      );
    },
    [
      openActionMenu,
      props.burnedIds,
      props.decryptionFailedIds,
      props.deviceId,
      reduceMotion,
      stableOnCopyFailedMessage,
      styles,
      tokens.gradientSent,
      tokens.textMuted,
      tokens.textSecondary,
    ],
  );

  const onScroll = useCallback((e: NativeSyntheticEvent<NativeScrollEvent>) => {
    const { contentOffset, contentSize, layoutMeasurement } = e.nativeEvent;
    const distanceFromBottom =
      contentSize.height - (contentOffset.y + layoutMeasurement.height);
    const nearBottom = distanceFromBottom <= NEAR_BOTTOM_THRESHOLD_PX;
    setIsNearBottom((prev) => {
      if (prev === nearBottom) return prev;
      return nearBottom;
    });
    if (nearBottom) {
      setShowJumpToLatest(false);
    }
  }, []);

  const onCopyChatIdRef = useRef(props.onCopyChatId);
  useEffect(() => {
    onCopyChatIdRef.current = props.onCopyChatId;
  }, [props.onCopyChatId]);
  const stableOnCopyChatId = useCallback(() => {
    onCopyChatIdRef.current();
  }, []);

  const renderEmpty = useCallback(
    () => (
      <ChatEmptyState
        chatId={props.chatId}
        onShareChatId={props.onShareChatId}
        onCopyChatId={stableOnCopyChatId}
      />
    ),
    [props.chatId, props.onShareChatId, stableOnCopyChatId],
  );

  const androidBackdropOpacity = useMemo(
    () => androidMenuAnim.interpolate({ inputRange: [0, 1], outputRange: [0, 1] }),
    [androidMenuAnim],
  );
  const androidSheetScale = useMemo(
    () => androidMenuAnim.interpolate({ inputRange: [0, 1], outputRange: [0.98, 1] }),
    [androidMenuAnim],
  );
  const androidSheetOpacity = useMemo(
    () => androidMenuAnim.interpolate({ inputRange: [0, 1], outputRange: [0, 1] }),
    [androidMenuAnim],
  );

  return (
    <>
      <FlashList
        ref={(r) => {
          listRef.current = r;
        }}
        style={styles.list}
        contentContainerStyle={{
          ...styles.listContent,
          paddingTop: LIST_EDGE_GAP,
          paddingBottom: props.listPaddingBottom + LIST_EDGE_GAP,
        }}
        data={decoratedRows}
        keyExtractor={keyExtractor}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode={Platform.OS === "ios" ? "interactive" : "on-drag"}
        renderItem={renderItem}
        ListEmptyComponent={renderEmpty}
        onScroll={onScroll}
        scrollEventThrottle={16}
      />
      {showJumpToLatest ? (
        <View pointerEvents="box-none" style={styles.jumpToLatestWrap}>
          <PressableScale
            accessibilityRole="button"
            accessibilityLabel={A11Y.labels.jumpToLatest}
            accessibilityHint={A11Y.hints.jumpToLatest}
            onPress={() => {
              scrollToLatest(true);
              setShowJumpToLatest(false);
            }}
            style={styles.jumpToLatestBtn}
          >
            <MaterialIcons name="south" size={IconSizes.sm} color={C.fg} />
            <Text style={styles.jumpToLatestText}>{Copy.chat.jumpToLatest}</Text>
          </PressableScale>
        </View>
      ) : null}
      {Platform.OS === "android" ? (
        <Modal
          visible={androidMenuVisible}
          transparent
          animationType="none"
          statusBarTranslucent
          onRequestClose={closeAndroidActionMenu}
        >
          <Pressable style={styles.actionBackdropPressable} onPress={closeAndroidActionMenu}>
            <Animated.View
              pointerEvents="none"
              style={[styles.actionBackdrop, { opacity: androidBackdropOpacity }]}
            />
          </Pressable>
          <View pointerEvents="box-none" style={styles.actionSheetContainer}>
            <Animated.View
              style={[
                {
                  opacity: androidSheetOpacity,
                  transform: [{ scale: androidSheetScale }],
                },
              ]}
            >
            <GlassCard style={styles.actionSheet}>
              {androidActionOptions.map((option) => (
                <PressableScale
                  key={option.key}
                  accessibilityRole="button"
                  accessibilityLabel={option.label}
                  accessibilityHint={
                    option.destructive
                      ? A11Y.hints.destructiveConfirm
                      : undefined
                  }
                  onPress={() => {
                    if (option.key !== ACTION_CANCEL && androidActionPayload) {
                      runAction(option.key, androidActionPayload);
                    }
                    closeAndroidActionMenu();
                  }}
                  style={[
                    styles.actionOption,
                    option.destructive ? styles.actionOptionDestructive : null,
                  ]}
                >
                  <Text
                    style={[
                      styles.actionOptionText,
                      option.destructive ? styles.actionOptionTextDestructive : null,
                    ]}
                  >
                    {option.label}
                  </Text>
                </PressableScale>
              ))}
            </GlassCard>
            </Animated.View>
          </View>
        </Modal>
      ) : null}
    </>
  );
}

function createStyles(
  C: MatrixColors,
  tokens: SemanticTokens,
): ReturnType<typeof StyleSheet.create> {
  return StyleSheet.create({
    list: {
      flex: 1,
      backgroundColor: C.bg,
    },
    listContent: {
      flexGrow: 1,
      paddingHorizontal: SR.S3,
    },
    // Outer wrapper: controls alignment and margin
    msgWrapper: {
      maxWidth: "82%",
      minWidth: 0,
    },
    msgWrapperMine: {
      alignSelf: "flex-end",
    },
    msgWrapperOther: {
      alignSelf: "flex-start",
    },
    msgSpaced: {
      marginTop: rs(10),
    },
    msgCompact: {
      marginTop: rs(3),
    },
    // Inner bubble: padding + border + background
    msgBubble: {
      paddingHorizontal: rs(12),
      paddingVertical: rs(10),
      borderRadius: R.lg,
      borderBottomRightRadius: R.xs,
    },
    msgBubbleSent: {
      ...tokens.shadowAccent,
    },
    msgOther: {
      borderWidth: 1,
      borderColor: tokens.dividerSubtle,
      backgroundColor: tokens.surfaceRaised,
      borderBottomRightRadius: R.lg,
      borderBottomLeftRadius: R.xs,
    },
    msgFailed: {
      borderWidth: 1,
      borderColor: tokens.dividerSubtle,
      backgroundColor: tokens.warningSubtle,
      borderBottomRightRadius: R.xs,
    },
    msgBodyOnGradient: {
      color: tokens.bubbleTextColor,
    },
    msgMetaOnGradient: {
      color: tokens.bubbleTextColor,
      opacity: 0.75,
    },
    metaRow: {
      marginBottom: rs(6),
      flexDirection: "row",
      alignItems: "flex-start",
      justifyContent: "space-between",
      gap: SR.S2,
    },
    failedBadge: {
      flexDirection: "row",
      alignItems: "center",
      alignSelf: "flex-start",
      flexShrink: 0,
      gap: rs(2),
      backgroundColor: tokens.dangerSubtle,
      borderRadius: R.pill,
      borderWidth: 1,
      borderColor: tokens.dividerSubtle,
      paddingHorizontal: rs(6),
      paddingVertical: rs(2),
    },
    failedBadgeText: {
      ...T.metaStrong(C),
      color: tokens.textSecondary,
      fontSize: rf(11),
    },
    failedHintRow: {
      marginTop: rs(7),
      flexDirection: "row",
      alignItems: "center",
      gap: SR.S1,
    },
    failedHintText: {
      ...T.meta(C),
      color: tokens.textMuted,
    },
    msgMeta: {
      ...T.meta(C),
      fontSize: rf(11),
      letterSpacing: 0.2,
      minWidth: 0,
      flexGrow: 0,
      flexShrink: 1,
      alignSelf: "flex-start",
    },
    msgBody: {
      ...T.body(C),
      color: C.textPrimary,
      fontSize: rf(15),
      lineHeight: Platform.OS === "android" ? 22 : 21,
      flexShrink: 1,
      textTransform: "none",
    },
    actionBackdropPressable: {
      ...StyleSheet.absoluteFillObject,
      justifyContent: "flex-end",
    },
    actionBackdrop: {
      ...StyleSheet.absoluteFillObject,
      backgroundColor: C.overlay,
    },
    actionSheetContainer: {
      ...StyleSheet.absoluteFillObject,
      justifyContent: "flex-end",
      padding: SR.S3,
      paddingBottom: SR.S4,
    },
    actionSheet: {
      borderRadius: R.lg,
      borderWidth: 1,
      borderColor: tokens.dividerSubtle,
      overflow: "hidden",
      ...tokens.shadowSoft,
    },
    actionOption: {
      minHeight: 44,
      paddingHorizontal: SR.S4,
      paddingVertical: SR.S3,
      borderBottomWidth: 1,
      borderBottomColor: tokens.dividerSubtle,
    },
    actionOptionDestructive: {
      backgroundColor: tokens.dangerSubtle,
    },
    actionOptionText: {
      ...T.body(C),
      color: C.textPrimary,
      textAlign: "left",
    },
    actionOptionTextDestructive: {
      color: C.danger,
      fontFamily: fonts.semibold,
    },
    jumpToLatestWrap: {
      position: "absolute",
      right: SR.S3,
      bottom: SR.S3,
    },
    jumpToLatestBtn: {
      minHeight: 40,
      borderRadius: R.pill,
      borderWidth: 1,
      borderColor: tokens.borderAccent,
      backgroundColor: tokens.surfaceAccent,
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: SR.S1,
      paddingHorizontal: SR.S3,
      ...tokens.shadowAccent,
    },
    jumpToLatestText: {
      ...T.metaStrong(C),
      color: C.fg,
    },
    seenLabel: {
      ...T.meta(C),
      color: tokens.textMuted,
      fontSize: rf(11),
      alignSelf: "flex-end",
      marginTop: rs(2),
      marginRight: rs(4),
    },
  });
}

export const ChatMessageList = React.memo(
  ChatMessageListImpl,
  (prev, next) =>
    prev.rows === next.rows &&
    prev.deviceId === next.deviceId &&
    prev.chatId === next.chatId &&
    prev.decryptionFailedIds === next.decryptionFailedIds &&
    prev.burnedIds === next.burnedIds &&
    prev.listPaddingBottom === next.listPaddingBottom &&
    prev.peerSeenMessageId === next.peerSeenMessageId &&
    prev.onRequestDelete === next.onRequestDelete &&
    prev.onSendReadReceipt === next.onSendReadReceipt &&
    prev.onShareChatId === next.onShareChatId &&
    prev.onCopyChatId === next.onCopyChatId &&
    prev.onCopyFailedMessage === next.onCopyFailedMessage &&
    prev.onShowMessageInfo === next.onShowMessageInfo,
);
