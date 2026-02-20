import { DeleteCapabilityErrorCode } from "@brnr/contracts";
import type { ChatId, MessageEnvelope, UUID } from "@brnr/contracts";
import { MAX_MESSAGE_LEN, MessageBodyType } from "@brnr/contracts";
import { MaterialIcons } from "@expo/vector-icons";
import * as Clipboard from "expo-clipboard";
import * as Crypto from "expo-crypto";
import React, { useCallback, useMemo, useRef, useState } from "react";
import {
  ActionSheetIOS,
  Alert,
  Animated,
  Easing,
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
import { AmbientBackground } from "../components/ambient/AmbientBackground";
import { ConfirmSheet } from "../components/ConfirmSheet";
import { PressableScale } from "../components/PressableScale";
import { ScanlineWipe } from "../components/ScanlineWipe";
import { useReduceMotion } from "../hooks/useReduceMotion";
import { A11Y } from "../styles/accessibility";
import { IconSizes, ICON_TOUCH_TARGET } from "../styles/icons";
import { S } from "../styles/spacing";
import type { SemanticTokens } from "../styles/tokens";
import { Copy } from "../styles/microcopy";
import { T } from "../styles/typography";
import { Toast, type ToastState } from "../components/Toast";
import { sessionStore } from "../state/session";
import { R, fonts, type MatrixColors } from "../styles/theme";
import { useAppTheme } from "../theme/AppThemeContext";
import { feedback } from "../utils/feedback";
import { sound } from "../utils/sound";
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
  onRetryConnection?: () => void;

  // onRetryFailed: (clientMessageId: UUID) => Promise<void>;
  // onCancelLocalMessage: (clientMessageId: UUID) => void;
}>;

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null;
}

function isDeleteCapabilityMissingError(v: unknown): boolean {
  if (!isRecord(v)) return false;
  return v.code === DeleteCapabilityErrorCode.Missing;
}

function getClientMessageId(env: MessageEnvelope): string | null {
  const maybe = env as unknown;
  if (!isRecord(maybe)) return null;
  const v = maybe["clientMessageId"];
  return typeof v === "string" && v.length > 0 ? v : null;
}

const COMPOSER_MIN_H = 44;
const COMPOSER_MAX_H = 140;
const LIST_BOTTOM_GAP = 12;
const COMPOSER_KEYBOARD_GAP = 8;

// NEW: line-snapped growth (must match styles.input)
const INPUT_LINE_HEIGHT = 20;
const INPUT_PADDING_V = 10 + 10; // paddingTop + paddingBottom
const INPUT_PADDING_H = 12;
const COUNTER_WARNING_REMAINING = 20;
const WIPE_ANIMATION_MS = 330;
const SECURE_NOTICE_MS = 1200;
const GOODBYE_FADE_MS = 120;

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

function animateMessageLayout(reduceMotion: boolean): void {
  if (reduceMotion) return;
  LayoutAnimation.configureNext({
    duration: 170,
    create: {
      type: LayoutAnimation.Types.easeInEaseOut,
      property: LayoutAnimation.Properties.opacity,
    },
    update: {
      type: LayoutAnimation.Types.easeInEaseOut,
    },
    delete: {
      type: LayoutAnimation.Types.easeInEaseOut,
      property: LayoutAnimation.Properties.opacity,
    },
  });
}

export function ChatScreen(props: Props): React.ReactElement {
  const { colors: C, tokens } = useAppTheme();
  const { reduceMotion } = useReduceMotion();
  const styles = React.useMemo(() => createStyles(C, tokens), [C, tokens]);
  React.useEffect(() => {
    enableLayoutAnimationsIfNeeded();
  }, []);

  const insets = useSafeAreaInsets();

  const [text, setText] = useState("");
  const [isComposerFocused, setIsComposerFocused] = useState(false);
  const [pending, setPending] = useState<ReadonlyArray<LocalPending>>([]);
  const pendingByLocalId = useRef(new Map<string, LocalPending>());
  const [toast, setToast] = useState<ToastState | null>(null);
  const [secureNoticeVisible, setSecureNoticeVisible] = useState(false);
  const [headerPulseKey, setHeaderPulseKey] = useState(0);
  const [retryingConnection, setRetryingConnection] = useState(false);

  const remaining = useMemo(() => MAX_MESSAGE_LEN - text.length, [text]);
  const canSend = text.trim().length > 0;
  const showCounter =
    isComposerFocused || remaining <= COUNTER_WARNING_REMAINING;

  // Composer autogrow (Animated height)
  const composerH = useRef(new Animated.Value(COMPOSER_MIN_H)).current;
  const [composerHVal, setComposerHVal] = useState(COMPOSER_MIN_H);
  const sendReadyScale = useRef(new Animated.Value(1)).current;
  const counterOpacity = useRef(new Animated.Value(showCounter ? 1 : 0)).current;

  // TextInput ref (for caret visibility once scrolling starts)
  type ScrollableInputRef = TextInput & {
    scrollToEnd?: (options?: Readonly<{ animated?: boolean }>) => void;
  };
  const inputRef = useRef<ScrollableInputRef | null>(null);
  const [headerHeight, setHeaderHeight] = useState(0);
  const [keyboardShown, setKeyboardShown] = useState(false);
  const [keyboardHeight, setKeyboardHeight] = useState(0);
  const [rootHeight, setRootHeight] = useState(0);
  const [baseRootHeight, setBaseRootHeight] = useState(0);
  const [isWiping, setIsWiping] = useState(false);
  const [messageListHeight, setMessageListHeight] = useState(0);
  const wipeProgress = useRef(new Animated.Value(0)).current;
  const secureNoticeOpacity = useRef(new Animated.Value(0)).current;
  const chatOpacity = useRef(new Animated.Value(1)).current;
  const secureTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const retryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const hasShownSecureMomentRef = useRef(false);
  const prevConnectionStatusRef = useRef(props.connectionStatus);
  const resetAndroidKeyboardState = useCallback((): void => {
    if (Platform.OS !== "android") return;
    setKeyboardShown(false);
    setKeyboardHeight(0);
  }, []);

  function startWipeAnimation(): void {
    if (reduceMotion) return;
    wipeProgress.stopAnimation();
    wipeProgress.setValue(0);
    setIsWiping(true);
    Animated.timing(wipeProgress, {
      toValue: 1,
      duration: WIPE_ANIMATION_MS,
      useNativeDriver: true,
    }).start(() => {
      setIsWiping(false);
      wipeProgress.setValue(0);
    });
  }

  const pulseHeaderStatus = useCallback((): void => {
    setHeaderPulseKey((x) => x + 1);
  }, []);

  const showSecureNotice = useCallback((): void => {
    pulseHeaderStatus();
    if (secureTimerRef.current) {
      clearTimeout(secureTimerRef.current);
      secureTimerRef.current = null;
    }
    setSecureNoticeVisible(true);

    if (reduceMotion) {
      secureNoticeOpacity.stopAnimation();
      secureNoticeOpacity.setValue(1);
      secureTimerRef.current = setTimeout(() => {
        setSecureNoticeVisible(false);
      }, SECURE_NOTICE_MS);
      return;
    }

    secureNoticeOpacity.stopAnimation();
    secureNoticeOpacity.setValue(0);
    Animated.sequence([
      Animated.timing(secureNoticeOpacity, {
        toValue: 1,
        duration: 120,
        easing: Easing.out(Easing.quad),
        useNativeDriver: true,
      }),
      Animated.delay(SECURE_NOTICE_MS),
      Animated.timing(secureNoticeOpacity, {
        toValue: 0,
        duration: 140,
        easing: Easing.in(Easing.quad),
        useNativeDriver: true,
      }),
    ]).start(({ finished }) => {
      if (!finished) return;
      setSecureNoticeVisible(false);
    });
  }, [pulseHeaderStatus, reduceMotion, secureNoticeOpacity]);

  async function runDisconnectWithGoodbye(): Promise<void> {
    if (reduceMotion) {
      props.onDisconnect();
      return;
    }

    await new Promise<void>((resolve) => {
      chatOpacity.stopAnimation();
      chatOpacity.setValue(1);
      Animated.timing(chatOpacity, {
        toValue: 0,
        duration: GOODBYE_FADE_MS,
        easing: Easing.out(Easing.quad),
        useNativeDriver: true,
      }).start(() => resolve());
    });
    props.onDisconnect();
  }

  function setComposerHeight(next: number): void {
    const clamped = clamp(next, COMPOSER_MIN_H, COMPOSER_MAX_H);
    if (clamped === composerHVal) return;
    setComposerHVal(clamped);
    if (reduceMotion) {
      composerH.stopAnimation();
      composerH.setValue(clamped);
      return;
    }
    Animated.timing(composerH, {
      toValue: clamped,
      duration: 110,
      useNativeDriver: false,
    }).start();
  }

  const handleShareChatId = useCallback(async (): Promise<void> => {
    pulseHeaderStatus();
    feedback.selection();
    sound.playSendTick();
    try {
      await Share.share({
        message: `Join my BRNR chat: ${props.chatId}`,
      });
    } catch {
      setToast({ message: "Couldn't open share sheet", kind: "error" });
    }
  }, [props.chatId, pulseHeaderStatus]);

  async function handleSend(): Promise<void> {
    const trimmed = text.trim();
    if (!trimmed) return;
    if (trimmed.length > MAX_MESSAGE_LEN) return;

    feedback.tap();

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
    animateMessageLayout(reduceMotion);
    pendingByLocalId.current.set(localId, local);
    setPending((p) => [...p, local]);

    try {
      await props.onSend(trimmed, clientMessageId);
      sound.playSendTick();
    } catch {
      const failed: LocalPending = { ...local, status: "failed" };
      pendingByLocalId.current.set(localId, failed);
      sessionStore.markPendingFailed(clientMessageId);
      animateMessageLayout(reduceMotion);
      setPending((p) => p.map((x) => (x.localId === localId ? failed : x)));
      setToast({ message: "Send failed. Check connection.", kind: "error" });
    }
  }

  const handleCopyFailedMessage = useCallback(async (messageText: string): Promise<void> => {
    feedback.selection();
    try {
      await Clipboard.setStringAsync(messageText);
      setToast({ message: "Message copied", kind: "success" });
    } catch {
      setToast({ message: "Couldn't copy message", kind: "error" });
    }
  }, []);

  function handleRetryConnection(): void {
    if (!props.onRetryConnection || retryingConnection) return;
    setRetryingConnection(true);
    props.onRetryConnection();
    if (retryTimerRef.current) {
      clearTimeout(retryTimerRef.current);
    }
    retryTimerRef.current = setTimeout(() => {
      setRetryingConnection(false);
      retryTimerRef.current = null;
    }, 1200);
  }

  React.useEffect(() => {
    const prev = prevConnectionStatusRef.current;
    const next = props.connectionStatus;
    const becameSecure = prev !== "connected" && next === "connected";

    if (becameSecure && !hasShownSecureMomentRef.current) {
      hasShownSecureMomentRef.current = true;
      feedback.success();
      showSecureNotice();
    }

    if (next === "disconnected") {
      hasShownSecureMomentRef.current = false;
    }

    prevConnectionStatusRef.current = next;
  }, [props.connectionStatus, showSecureNotice]);

  React.useEffect(() => {
    if (props.connectionStatus !== "connected") return;
    if (retryTimerRef.current) {
      clearTimeout(retryTimerRef.current);
      retryTimerRef.current = null;
    }
    setRetryingConnection(false);
  }, [props.connectionStatus]);

  React.useEffect(() => {
    return () => {
      if (secureTimerRef.current) {
        clearTimeout(secureTimerRef.current);
      }
      if (retryTimerRef.current) {
        clearTimeout(retryTimerRef.current);
      }
    };
  }, []);

  React.useEffect(() => {
    const toValue = showCounter ? 1 : 0;
    if (reduceMotion) {
      counterOpacity.stopAnimation();
      counterOpacity.setValue(toValue);
      return;
    }
    Animated.timing(counterOpacity, {
      toValue,
      duration: 120,
      easing: Easing.out(Easing.quad),
      useNativeDriver: true,
    }).start();
  }, [counterOpacity, reduceMotion, showCounter]);

  React.useEffect(() => {
    if (reduceMotion) {
      sendReadyScale.stopAnimation();
      sendReadyScale.setValue(1);
      return;
    }
    if (!canSend) {
      sendReadyScale.stopAnimation();
      sendReadyScale.setValue(1);
      return;
    }
    sendReadyScale.stopAnimation();
    sendReadyScale.setValue(0.97);
    Animated.timing(sendReadyScale, {
      toValue: 1,
      duration: 130,
      easing: Easing.out(Easing.quad),
      useNativeDriver: true,
    }).start();
  }, [canSend, reduceMotion, sendReadyScale]);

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
      animateMessageLayout(reduceMotion);
      setPending(nextPending);
    }
  }, [pending, props.messages, props.chatId, reduceMotion]);

  React.useEffect(() => {
    function onKeyboardShow(e: KeyboardEvent): void {
      setKeyboardShown(true);
      if (Platform.OS === "android") {
        setKeyboardHeight(e.endCoordinates.height);
      }
    }

    function onKeyboardHide(): void {
      if (Platform.OS === "android") {
        resetAndroidKeyboardState();
        return;
      }
      setKeyboardShown(false);
    }

    const showEvent =
      Platform.OS === "ios" ? "keyboardWillShow" : "keyboardDidShow";
    const hideEvent =
      Platform.OS === "ios" ? "keyboardWillHide" : "keyboardDidHide";
    const showSub = Keyboard.addListener(showEvent, onKeyboardShow);
    const hideSub = Keyboard.addListener(hideEvent, onKeyboardHide);

    return () => {
      showSub.remove();
      hideSub.remove();
    };
  }, [resetAndroidKeyboardState]);

  React.useEffect(() => {
    if (Platform.OS !== "android") return;
    if (isComposerFocused || !keyboardShown) return;
    resetAndroidKeyboardState();
  }, [isComposerFocused, keyboardShown, resetAndroidKeyboardState]);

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

  const hasE2eeV2Message = useMemo(
    () => props.messages.some((m) => m.bodyType === MessageBodyType.E2EEv2),
    [props.messages],
  );

  // Keep a small comfortable gap above the composer.
  const listBottomPad = LIST_BOTTOM_GAP;
  const keyboardVerticalOffset =
    Platform.OS === "ios" ? insets.top : insets.top + headerHeight;
  const androidKeyboardCoveredByKav = Math.max(0, baseRootHeight - rootHeight);
  const androidComposerKeyboardInset =
    Platform.OS === "android" && keyboardShown
      ? Math.max(0, keyboardHeight - androidKeyboardCoveredByKav)
      : 0;
  const composerBottomPadding = keyboardShown
    ? COMPOSER_KEYBOARD_GAP
    : Math.max(insets.bottom, COMPOSER_KEYBOARD_GAP);

  type ConfirmKind = "delete" | "panic" | "disconnect" | "retry_failed";

  const [confirmOpen, setConfirmOpen] = useState(false);
  const [confirmBusy, setConfirmBusy] = useState(false);
  const [confirmKind, setConfirmKind] = useState<ConfirmKind>("delete");
  const [confirmDeleteId, setConfirmDeleteId] = useState<UUID | null>(null);
  const [confirmFailedClientId, setConfirmFailedClientId] =
    useState<UUID | null>(null);
  const [panicConfirmStep, setPanicConfirmStep] = useState(0);

  const openConfirmDelete = useCallback((messageId: UUID): void => {
    setConfirmKind("delete");
    setConfirmDeleteId(messageId);
    setConfirmOpen(true);
  }, []);

  const openConfirmPanic = useCallback((): void => {
    setConfirmKind("panic");
    setConfirmDeleteId(null);
    setPanicConfirmStep(0);
    setConfirmOpen(true);
  }, []);

  const openConfirmDisconnect = useCallback((): void => {
    setConfirmKind("disconnect");
    setConfirmDeleteId(null);
    setPanicConfirmStep(0);
    setConfirmOpen(true);
  }, []);

  const handleOpenSecuritySheet = useCallback((): void => {
    feedback.selection();
    const verifyLabel = __DEV__ ? "Verify (coming soon)" : "Encryption details";
    const options = ["Encryption: On", verifyLabel, "Cancel"];
    const cancelButtonIndex = 2;

    if (Platform.OS === "ios") {
      ActionSheetIOS.showActionSheetWithOptions(
        {
          options,
          cancelButtonIndex,
          title: "Security",
          message: "Messages are end-to-end encrypted in this room.",
        },
        (selectedIndex) => {
          if (selectedIndex === 1 && __DEV__) {
            setToast({ message: "Verification UI coming soon", kind: "success" });
          }
        },
      );
      return;
    }

    Alert.alert(
      "Security",
      "Messages are end-to-end encrypted in this room.",
      [
        {
          text: verifyLabel,
          onPress: () => {
            if (__DEV__) {
              setToast({ message: "Verification UI coming soon", kind: "success" });
            }
          },
        },
        { text: "OK", style: "cancel" },
      ],
      { cancelable: true },
    );
  }, []);

  const handleOpenOverflowMenu = useCallback((): void => {
    feedback.selection();
    if (Platform.OS === "ios") {
      const options = ["Disconnect", "Panic wipe chat", "Cancel"];
      ActionSheetIOS.showActionSheetWithOptions(
        {
          options,
          cancelButtonIndex: 2,
          destructiveButtonIndex: 1,
          title: "Chat actions",
        },
        (selectedIndex) => {
          if (selectedIndex === 0) {
            openConfirmDisconnect();
          }
          if (selectedIndex === 1) {
            openConfirmPanic();
          }
        },
      );
      return;
    }

    Alert.alert("Chat actions", "Choose an action for this chat.", [
      { text: "Cancel", style: "cancel" },
      { text: "Disconnect", onPress: openConfirmDisconnect },
      { text: "Panic wipe chat", style: "destructive", onPress: openConfirmPanic },
    ]);
  }, [openConfirmDisconnect, openConfirmPanic]);

  async function runConfirm(): Promise<void> {
    if (confirmBusy) return;
    setConfirmBusy(true);
    let shouldCloseSheet = true;

    try {
      if (confirmKind === "delete") {
        if (!confirmDeleteId) return;
        await props.onDelete(confirmDeleteId);
        setToast({ message: "Message deleted", kind: "success" });
        return;
      }

      if (confirmKind === "panic") {
        if (panicConfirmStep === 0) {
          feedback.mediumTap();
          setPanicConfirmStep(1);
          setToast({ message: "Tap Wipe chat again to confirm", kind: "error" });
          shouldCloseSheet = false;
          return;
        }
        feedback.warning();
        sound.playWipeTick();
        if (!reduceMotion) {
          startWipeAnimation();
        }
        props.onPanicWipe();
        return;
      }

      if (confirmKind === "disconnect") {
        await runDisconnectWithGoodbye();
        return;
      }

      if (confirmKind === "retry_failed") {
        if (!confirmFailedClientId) return;
        // await props.onRetryFailed(confirmFailedClientId);
        setToast({ message: "Retrying…", kind: "success" });
        return;
      }
    } catch (err) {
      if (confirmKind === "delete" && isDeleteCapabilityMissingError(err)) {
        setToast({ message: "Can't delete this message on this device", kind: "error" });
      } else if (confirmKind === "delete") {
        setToast({ message: "Delete failed", kind: "error" });
      } else {
        setToast({ message: "Action failed", kind: "error" });
      }
    } finally {
      setConfirmBusy(false);
      if (shouldCloseSheet) {
        setConfirmOpen(false);
        setConfirmDeleteId(null);
        setConfirmFailedClientId(null);
        setPanicConfirmStep(0);
      }
    }
  }

  const handleRequestDelete = useCallback(
    (messageId: UUID): void => {
      feedback.selection();
      openConfirmDelete(messageId);
    },
    [openConfirmDelete],
  );

  const handleCopyFailedFromList = useCallback((messageText: string): void => {
    void handleCopyFailedMessage(messageText);
  }, [handleCopyFailedMessage]);

  const handleShareFromList = useCallback((): void => {
    void handleShareChatId();
  }, [handleShareChatId]);
  const handleMessageInfoFromList = useCallback((infoText: string): void => {
    setToast({ message: infoText, kind: "success" });
  }, []);

  return (
    <SafeAreaView style={styles.safe} edges={["top", "left", "right"]}>
      <AmbientBackground />
      <Toast
        toast={toast}
        onHidden={() => setToast(null)}
        position="top"
        topOffset={headerHeight + 4}
      />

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
        <Animated.View style={{ flex: 1, opacity: chatOpacity }}>
          <View
            onLayout={(e) => {
              setHeaderHeight(e.nativeEvent.layout.height);
            }}
          >
            <ChatHeader
              chatId={props.chatId}
              status={props.connectionStatus}
              onShare={() => void handleShareChatId()}
              onOpenSecuritySheet={handleOpenSecuritySheet}
              onOpenOverflowMenu={handleOpenOverflowMenu}
              statusPulseKey={headerPulseKey}
              reduceMotion={reduceMotion}
              showE2eeV2Debug={hasE2eeV2Message}
            />
          </View>

          {props.connectionStatus !== "connected" ? (
            <View style={styles.connectionBanner}>
              <Text style={styles.connectionBannerText}>
                {props.connectionStatus === "connecting"
                  ? "Connecting… Messages will sync when connected."
                  : props.connectionStatus === "error"
                    ? "Connection error. Retry or disconnect to return."
                    : "You're offline. Retry or disconnect to return."}
              </Text>
              {props.connectionStatus !== "connecting" && props.onRetryConnection ? (
                <PressableScale
                  accessibilityRole="button"
                  accessibilityLabel={A11Y.labels.retryConnection}
                  accessibilityHint={A11Y.hints.retryConnection}
                  onPress={handleRetryConnection}
                  disabled={retryingConnection}
                  style={[
                    styles.connectionRetryBtn,
                    retryingConnection ? styles.connectionRetryBtnDisabled : null,
                  ]}
                >
                  <Text style={styles.connectionRetryBtnText}>
                    {retryingConnection ? "Retrying..." : "Retry"}
                  </Text>
                </PressableScale>
              ) : null}
            </View>
          ) : null}

          {secureNoticeVisible ? (
            <Animated.View
              pointerEvents="none"
              style={[
                styles.secureNoticeWrap,
                { opacity: secureNoticeOpacity },
              ]}
            >
              <View style={styles.secureNoticePill}>
                <Text style={styles.secureNoticeText}>Secure session established</Text>
              </View>
            </Animated.View>
          ) : null}

          <View
            style={styles.messageListWrap}
            onLayout={(e) => {
              setMessageListHeight(e.nativeEvent.layout.height);
            }}
          >
            <ChatMessageList
              rows={merged}
              deviceId={props.deviceId}
              listPaddingBottom={listBottomPad}
              onShareChatId={handleShareFromList}
              onRequestDelete={handleRequestDelete}
              onCopyFailedMessage={handleCopyFailedFromList}
              onShowMessageInfo={handleMessageInfoFromList}
            />

            {!reduceMotion && isWiping && messageListHeight > 0 ? (
              <ScanlineWipe progress={wipeProgress} height={messageListHeight} />
            ) : null}
          </View>

          {/* WhatsApp-style composer with line-snapped growth */}
          <View
            style={[
              styles.composer,
              { paddingBottom: composerBottomPadding },
              Platform.OS === "android"
                ? { marginBottom: androidComposerKeyboardInset }
                : null,
            ]}
          >
            <View style={styles.waRow}>
              <Animated.View
                style={[
                  styles.inputShell,
                  isComposerFocused ? styles.inputShellFocused : null,
                  { height: composerH, flex: 1 },
                ]}
              >
                <View style={styles.inputInnerRow}>
                  <TextInput
                    ref={(r) => {
                      inputRef.current = r;
                    }}
                    value={text}
                    onChangeText={(t) => {
                      const next = t.slice(0, MAX_MESSAGE_LEN);
                      setText(next);
                      if (next.length === 0) {
                        setComposerHeight(COMPOSER_MIN_H);
                      }
                    }}
                    accessibilityLabel={A11Y.labels.messageComposer}
                    accessibilityHint={A11Y.hints.messageComposer}
                    allowFontScaling
                    autoCorrect={true}
                    autoCapitalize="sentences"
                    multiline
                    textAlignVertical="top"
                    placeholder={Copy.chat.composerPlaceholder}
                    placeholderTextColor={C.muted}
                    onContentSizeChange={(e) => {
                      if (text.length === 0) {
                        setComposerHeight(COMPOSER_MIN_H);
                        return;
                      }
                      const contentHeight = e.nativeEvent.contentSize.height;
                      const oneLineContentHeight = INPUT_LINE_HEIGHT + INPUT_PADDING_V;
                      const extraLines = Math.max(
                        0,
                        Math.ceil(
                          (contentHeight - oneLineContentHeight - 1) / INPUT_LINE_HEIGHT,
                        ),
                      );
                      const nextHeight = COMPOSER_MIN_H + extraLines * INPUT_LINE_HEIGHT;
                      setComposerHeight(nextHeight);
                    }}
                    // Grow until max, then scroll inside.
                    scrollEnabled={composerHVal >= COMPOSER_MAX_H}
                    onSelectionChange={() => {
                      // Keep caret visible once we start scrolling (helps on Android).
                      if (composerHVal < COMPOSER_MAX_H) return;
                      requestAnimationFrame(() => {
                        inputRef.current?.scrollToEnd?.({
                          animated: false,
                        });
                      });
                    }}
                    onFocus={() => setIsComposerFocused(true)}
                    onBlur={() => {
                      setIsComposerFocused(false);
                      resetAndroidKeyboardState();
                    }}
                    style={styles.input}
                  />
                </View>
              </Animated.View>

              <View pointerEvents="none" style={styles.counterOutside}>
                <Animated.Text
                  style={[
                    styles.waCounter,
                    { opacity: counterOpacity },
                  ]}
                >
                  {remaining}
                </Animated.Text>
              </View>

              <Animated.View
                style={reduceMotion ? undefined : { transform: [{ scale: sendReadyScale }] }}
              >
                <PressableScale
                  accessibilityRole="button"
                  accessibilityLabel={A11Y.labels.sendMessage}
                  accessibilityHint={A11Y.hints.sendMessage}
                  onPress={() => void handleSend()}
                  disabled={!canSend}
                  enableGlow={canSend}
                  glowStyle="soft"
                  style={[
                    styles.waSendBtn,
                    canSend ? styles.waSendBtnEnabled : styles.waSendBtnDisabled,
                  ]}
                >
                  <MaterialIcons
                    name="send"
                    size={IconSizes.md}
                    color={canSend ? C.fg : C.muted}
                  />
                </PressableScale>
              </Animated.View>
            </View>
          </View>
        </Animated.View>
      </KeyboardAvoidingView>

      <ConfirmSheet
        visible={confirmOpen}
        danger={confirmKind === "panic" || confirmKind === "delete"}
        disabled={confirmBusy}
        confirmAccessibilityLabel={
          confirmKind === "panic" || confirmKind === "delete"
            ? A11Y.labels.destructiveConfirm
            : undefined
        }
        cancelAccessibilityLabel={
          confirmKind === "panic" || confirmKind === "delete"
            ? A11Y.labels.destructiveCancel
            : undefined
        }
        title={
          confirmKind === "delete"
            ? "Delete message?"
            : confirmKind === "panic"
              ? "Wipe chat for everyone?"
              : confirmKind === "disconnect"
                ? "End session?"
                : "Retry sending?"
        }
        message={
          confirmKind === "delete"
            ? "This removes the message from the chat."
            : confirmKind === "panic"
              ? panicConfirmStep === 0
                ? "This permanently removes all messages for everyone in this room. Continue to review this action."
                : "Final step: wiping is permanent for everyone in this room."
              : confirmKind === "disconnect"
                ? "This ends this session on this device. You can reconnect using the same Chat ID."
                : "This message failed to send."
        }
        cancelText={confirmKind === "retry_failed" ? "Cancel send" : "Cancel"}
        confirmText={
          confirmKind === "delete"
            ? "Delete message"
            : confirmKind === "panic"
              ? panicConfirmStep === 0
                ? "Continue"
                : "Wipe chat"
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
          setPanicConfirmStep(0);
        }}
        onConfirm={() => void runConfirm()}
      />
    </SafeAreaView>
  );
}

function createStyles(
  C: MatrixColors,
  tokens: SemanticTokens,
): ReturnType<typeof StyleSheet.create> {
  return StyleSheet.create({
    safe: { flex: 1, backgroundColor: C.bg },
    root: { flex: 1, backgroundColor: C.bg, fontFamily: fonts.regular },
    messageListWrap: {
      flex: 1,
      position: "relative",
    },
    secureNoticeWrap: {
      alignItems: "center",
      marginTop: 4,
      marginBottom: 4,
      zIndex: 5,
    },
    secureNoticePill: {
      borderRadius: 999,
      borderWidth: 1,
      borderColor: C.border,
      backgroundColor: C.panel,
      paddingHorizontal: S.S3,
      paddingVertical: 7,
    },
    secureNoticeText: {
      ...T.metaStrong(C),
      color: C.fg,
      textTransform: "uppercase",
      letterSpacing: 0.4,
    },
    connectionBanner: {
      marginHorizontal: S.S3,
      marginTop: S.S2,
      marginBottom: S.S1,
      paddingHorizontal: S.S3,
      paddingVertical: S.S2,
      borderWidth: 1,
      borderColor: tokens.dividerSubtle,
      borderRadius: R.md,
      backgroundColor: tokens.surfaceRaised,
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      gap: S.S2,
    },
    connectionBannerText: {
      ...T.meta(C),
      color: C.fg,
      textTransform: "none",
      flex: 1,
    },
    connectionRetryBtn: {
      minHeight: 44,
      borderRadius: R.pill,
      borderWidth: 1,
      borderColor: tokens.dividerSubtle,
      backgroundColor: tokens.surface2,
      paddingHorizontal: S.S3,
      alignItems: "center",
      justifyContent: "center",
    },
    connectionRetryBtnDisabled: {
      opacity: 0.7,
    },
    connectionRetryBtnText: {
      ...T.labelCaps(C),
      textAlign: "center",
    },
    composer: {
      borderTopWidth: 1,
      borderTopColor: tokens.dividerSubtle,
      paddingTop: S.S2,
      paddingHorizontal: S.S3,
      backgroundColor: tokens.surfaceOverlay,
    },
    inputShell: {
      borderWidth: 1,
      borderColor: tokens.dividerSubtle,
      borderRadius: R.lg,
      backgroundColor: tokens.surfaceRaised,
      overflow: "hidden",
      ...tokens.shadowSoft,
    },
    inputShellFocused: {
      borderColor: C.fg,
    },
    inputInnerRow: {
      flex: 1,
      flexDirection: "row",
      alignItems: "stretch",
    },
    input: {
      flex: 1,
      paddingLeft: INPUT_PADDING_H,
      paddingRight: INPUT_PADDING_H,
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
      gap: S.S2,
    },
    counterOutside: {
      minWidth: 26,
      alignItems: "flex-end",
      justifyContent: "flex-end",
      paddingBottom: 8,
    },
    waCounter: {
      ...T.meta(C),
      color: C.muted,
    },
    waSendBtn: {
      width: ICON_TOUCH_TARGET,
      height: ICON_TOUCH_TARGET,
      borderRadius: 999,
      borderWidth: 1,
      alignItems: "center",
      justifyContent: "center",
    },
    waSendBtnEnabled: {
      backgroundColor: tokens.surface2,
      borderColor: C.border,
      ...tokens.shadowSoft,
    },
    waSendBtnDisabled: {
      backgroundColor: C.panel2,
      borderColor: C.border,
      opacity: 0.62,
    },
  });
}
