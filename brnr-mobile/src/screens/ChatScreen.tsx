import type { ChatId, MessageEnvelope, ReportCategory, ReportBundleResponseDto, UUID } from "@brnr/contracts";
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
    KeyboardAvoidingView,
    Platform,
    Share,
    Text,
    TextInput,
    View
} from "react-native";
import Reanimated, {
    cancelAnimation,
    KeyboardState,
    runOnJS,
    useAnimatedKeyboard,
    useAnimatedStyle,
    useSharedValue,
    withTiming,
} from "react-native-reanimated";
import {
    SafeAreaView,
    useSafeAreaInsets
} from "react-native-safe-area-context";
import { LinearGradient } from "expo-linear-gradient";
import { ChatActionsSheet, type ChatAction } from "../components/ChatActionsSheet";
import { ConfirmSheet } from "../components/ConfirmSheet";
import { PressableScale } from "../components/PressableScale";
import { ReportSheet } from "../components/ReportSheet";
import { SafetyNumberSheet } from "../components/SafetyNumberSheet";
import { ScanlineWipe } from "../components/ScanlineWipe";
import { StatusRibbon } from "../components/StatusRibbon";
import { Toast, type ToastState } from "../components/Toast";
import { TypingIndicator } from "../components/TypingIndicator";
import type { ReportPreviewMessage } from "../hooks/useChatSession";
import { useReduceMotion } from "../hooks/useReduceMotion";
import { sessionStore } from "../state/session";
import { A11Y } from "../styles/accessibility";
import { IconSizes } from "../styles/icons";
import { Copy } from "../styles/microcopy";
import { SR } from "../styles/spacing";
import { useAppTheme } from "../theme/AppThemeContext";
import { feedback } from "../utils/feedback";
import { sound } from "../utils/sound";
import { pickAndSendImage, captureAndSendImage } from "../hooks/useImageSend";
import {
  startVoiceRecording,
  stopAndSendVoice,
  cancelVoiceRecording,
} from "../hooks/useVoiceSend";
import { ChatHeader } from "./chat/ChatHeader";
import { ChatMessageList } from "./chat/ChatMessageList";
import { createChatScreenStyles } from "./chat/ChatScreen.styles";
import {
    animateMessageLayout,
    COMPOSER_KEYBOARD_GAP,
    COMPOSER_MAX_H,
    COMPOSER_MIN_H,
    COUNTER_WARNING_REMAINING,
    enableLayoutAnimationsIfNeeded,
    getClientMessageId,
    GOODBYE_FADE_MS,
    isDeleteCapabilityMissingError,
    LIST_BOTTOM_GAP,
    SECURE_NOTICE_MS,
    WIPE_ANIMATION_MS
} from "./chat/chatScreenHelpers";
import type { LocalPending, Row } from "./chat/types";

type Props = Readonly<{
  chatId: ChatId;
  deviceId: UUID;
  connectionStatus: "disconnected" | "connecting" | "connected" | "error";
  messages: ReadonlyArray<MessageEnvelope>;
  decryptionFailedIds: ReadonlySet<string>;
  burnedIds: ReadonlySet<string>;
  onSend: (text: string, clientMessageId: UUID, opts?: { burnAfterReading?: boolean }) => Promise<void>;
  onDelete: (messageId: UUID) => Promise<void>;
  onDisconnect: () => void;
  onPanicWipe: () => void;
  onRetryConnection?: () => void;
  /** Epoch ms timestamp updated each time a new participant joins; triggers an in-chat toast. */
  participantJoinedAt?: number | null;
  /** Whether the remote peer is currently typing. */
  isPeerTyping?: boolean;
  /** The messageId of the most recent message the peer has seen. Null = no receipt yet or receipts disabled. */
  peerSeenMessageId?: string | null;
  onTypingStart?: () => void;
  onTypingStop?: () => void;
  /** Called when a message becomes visible; caller decides whether to emit the receipt. */
  onSendReadReceipt?: (messageId: string) => void;
  /** Resolves to safety number data, or null if not yet available. */
  onGetSafetyNumber?: () => Promise<{ number: string; changed: boolean } | null>;
  /** Synchronous preview of the message bundle a report would include right now. */
  onGetReportPreview?: () => ReportPreviewMessage[];
  /** Submits exactly the given (previously previewed) message bundle. */
  onSubmitReport?: (input: {
    category: ReportCategory;
    note?: string;
    messages: ReadonlyArray<ReportPreviewMessage>;
  }) => Promise<ReportBundleResponseDto | null>;
  /** Blocks the current chat: server-side freeze + local device block-list, then disconnects. */
  onBlockChat?: () => Promise<void>;
}>;

export function ChatScreen(props: Props): React.ReactElement {
  const { colors: C, tokens } = useAppTheme();
  const { reduceMotion } = useReduceMotion();
  const styles = React.useMemo(
    () => createChatScreenStyles(C, tokens),
    [C, tokens],
  );
  React.useEffect(() => {
    enableLayoutAnimationsIfNeeded();
  }, []);

  const insets = useSafeAreaInsets();

  const [text, setText] = useState("");
  const [isComposerFocused, setIsComposerFocused] = useState(false);
  const [burnMode, setBurnMode] = useState(false);
  const [voiceRecording, setVoiceRecording] = useState(false);
  const [mediaSending, setMediaSending] = useState(false);
  const [pending, setPending] = useState<ReadonlyArray<LocalPending>>([]);
  const pendingByLocalId = useRef(new Map<string, LocalPending>());
  const [toast, setToast] = useState<ToastState | null>(null);
  const [secureNoticeVisible, setSecureNoticeVisible] = useState(false);
  const [retryingConnection, setRetryingConnection] = useState(false);
  const [safetyNumberOpen, setSafetyNumberOpen] = useState(false);
  const [safetyNumberState, setSafetyNumberState] = useState<
    | { kind: "loading" }
    | { kind: "unavailable" }
    | { kind: "ok"; number: string }
    | { kind: "changed"; number: string }
  >({ kind: "loading" });

  // Show a toast whenever a new participant joins the chat.
  React.useEffect(() => {
    if (!props.participantJoinedAt) return;
    setToast({ message: Copy.toasts.participantJoined, kind: "success" });
  }, [props.participantJoinedAt]);

  const remaining = useMemo(() => MAX_MESSAGE_LEN - text.length, [text]);
  const canSend = text.trim().length > 0;
  const showCounter =
    isComposerFocused || remaining <= COUNTER_WARNING_REMAINING;

  // Composer natural-growth: controlled height tracks onContentSizeChange.
  // scrollEnabled flips to true once content exceeds COMPOSER_MAX_H.
  const [inputHeight, setInputHeight] = useState(COMPOSER_MIN_H);
  const composerScrollEnabled = inputHeight >= COMPOSER_MAX_H;
  const sendReadyScale = useRef(new Animated.Value(1)).current;
  // Micro-pulse played on successful message send: 1 → 1.06 → 1 (spring)
  const sendSuccessScale = useRef(new Animated.Value(1)).current;
  // Animated focus ring: 0 = unfocused border, 1 = focused accent border
  const inputFocusAnim = useRef(new Animated.Value(0)).current;
  const counterOpacity = useRef(
    new Animated.Value(showCounter ? 1 : 0),
  ).current;

  // TextInput ref (for caret visibility once scrolling starts)
  type ScrollableInputRef = TextInput & {
    scrollToEnd?: (options?: Readonly<{ animated?: boolean }>) => void;
  };
  const inputRef = useRef<ScrollableInputRef | null>(null);
  const [headerHeight, setHeaderHeight] = useState(0);

  // Reanimated: composer bottom padding tracks keyboard via UI-thread animation
  const baseComposerPad = Math.max(insets.bottom, COMPOSER_KEYBOARD_GAP);
  const keyboard = useAnimatedKeyboard();
  const composerPadStyle = useAnimatedStyle(() => {
    const isKeyboardVisible =
      keyboard.state.value === KeyboardState.OPEN ||
      keyboard.state.value === KeyboardState.OPENING;
    return {
      paddingBottom: withTiming(
        isKeyboardVisible ? COMPOSER_KEYBOARD_GAP : baseComposerPad,
        { duration: 220 },
      ),
    };
  });
  const [isWiping, setIsWiping] = useState(false);
  const [messageListHeight, setMessageListHeight] = useState(0);
  const wipeProgress = useSharedValue(0);
  const secureNoticeOpacity = useRef(new Animated.Value(0)).current;
  // Shimmer sweep across secure notice pill — fires once after fade-in
  const shimmerTranslateX = useRef(new Animated.Value(-120)).current;
  const chatOpacity = useRef(new Animated.Value(1)).current;
  const secureTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const retryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const typingDebounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const hasShownSecureMomentRef = useRef(false);
  const prevConnectionStatusRef = useRef(props.connectionStatus);

  function startWipeAnimation(onComplete?: () => void): void {
    cancelAnimation(wipeProgress);
    wipeProgress.value = 0;

    if (reduceMotion) {
      onComplete?.();
      return;
    }

    setIsWiping(true);
    wipeProgress.value = withTiming(
      1,
      { duration: WIPE_ANIMATION_MS },
      (finished) => {
        runOnJS(setIsWiping)(false);
        if (finished && onComplete) {
          runOnJS(onComplete)();
        }
      },
    );
  }

  const showSecureNotice = useCallback((): void => {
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
    shimmerTranslateX.stopAnimation();
    shimmerTranslateX.setValue(-120);
    Animated.sequence([
      Animated.timing(secureNoticeOpacity, {
        toValue: 1,
        duration: 120,
        easing: Easing.out(Easing.quad),
        useNativeDriver: true,
      }),
      Animated.timing(shimmerTranslateX, {
        toValue: 120,
        duration: 160,
        easing: Easing.out(Easing.quad),
        useNativeDriver: true,
      }),
      Animated.delay(SECURE_NOTICE_MS - 160),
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
  }, [reduceMotion, secureNoticeOpacity, shimmerTranslateX]);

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

  const handleShareChatId = useCallback(async (): Promise<void> => {
    feedback.selection();
    sound.playSendTick();
    try {
      await Share.share({
        message: Copy.chat.shareChatTemplate(props.chatId),
      });
    } catch {
      setToast({ message: Copy.chat.couldntOpenShareSheet, kind: "error" });
    }
  }, [props.chatId]);

  async function handleSend(): Promise<void> {
    const trimmed = text.trim();
    if (!trimmed) return;
    if (trimmed.length > MAX_MESSAGE_LEN) return;

    feedback.tap();

    const localId = `local:${Date.now()}:${Math.random().toString(16).slice(2)}`;
    const createdAt = new Date().toISOString();
    const clientMessageId = Crypto.randomUUID();

    // Reset input (natural height collapses with text)
    setText("");
    setInputHeight(COMPOSER_MIN_H);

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
      await props.onSend(trimmed, clientMessageId, burnMode ? { burnAfterReading: true } : undefined);
      sound.playSendTick();
      // Micro-pulse on the send button to confirm dispatch
      if (!reduceMotion) {
        sendSuccessScale.setValue(1);
        Animated.sequence([
          Animated.spring(sendSuccessScale, {
            toValue: 1.06,
            useNativeDriver: true,
            speed: 28,
            bounciness: 6,
          }),
          Animated.spring(sendSuccessScale, {
            toValue: 1,
            useNativeDriver: true,
            speed: 28,
            bounciness: 0,
          }),
        ]).start();
      }
    } catch {
      const failed: LocalPending = { ...local, status: "failed" };
      pendingByLocalId.current.set(localId, failed);
      sessionStore.markPendingFailed(clientMessageId);
      animateMessageLayout(reduceMotion);
      setPending((p) => p.map((x) => (x.localId === localId ? failed : x)));
      setToast({ message: Copy.chat.sendFailedCheckConnection, kind: "error" });
    }
  }

  async function sendMediaPayload(payloadJson: string): Promise<void> {
    const clientMessageId = Crypto.randomUUID();
    const createdAt = new Date().toISOString();
    const localId = `local:${Date.now()}:${Math.random().toString(16).slice(2)}`;

    sessionStore.setPendingPlaintext(clientMessageId, payloadJson, createdAt);
    animateMessageLayout(reduceMotion);
    pendingByLocalId.current.set(localId, {
      localId,
      createdAt,
      text: payloadJson,
      status: "pending",
      clientMessageId,
    });
    setPending((p) => [
      ...p,
      { localId, createdAt, text: payloadJson, status: "pending", clientMessageId },
    ]);

    try {
      await props.onSend(payloadJson, clientMessageId);
    } catch {
      setPending((p) =>
        p.map((m) =>
          m.localId === localId ? { ...m, status: "failed" } : m,
        ),
      );
      pendingByLocalId.current.set(localId, {
        ...pendingByLocalId.current.get(localId)!,
        status: "failed",
      });
      setToast({ message: Copy.chat.sendFailedCheckConnection, kind: "error" });
    }
  }

  async function handleImageSend(): Promise<void> {
    if (mediaSending) return;
    setMediaSending(true);
    feedback.tap();

    try {
      const result = await pickAndSendImage();
      if (!result.ok) {
        if (result.reason === "permission_denied") {
          setToast({ message: Copy.media.imagePermissionDenied, kind: "error" });
        } else if (result.reason === "upload_failed") {
          setToast({ message: Copy.media.uploadFailed, kind: "error" });
        }
        return;
      }
      await sendMediaPayload(JSON.stringify(result.bodyPayload));
    } finally {
      setMediaSending(false);
    }
  }

  async function handleCameraCapture(): Promise<void> {
    if (mediaSending) return;
    setMediaSending(true);
    feedback.tap();

    try {
      const result = await captureAndSendImage();
      if (!result.ok) {
        if (result.reason === "permission_denied") {
          setToast({ message: Copy.media.cameraPermissionDenied, kind: "error" });
        } else if (result.reason === "upload_failed") {
          setToast({ message: Copy.media.uploadFailed, kind: "error" });
        }
        return;
      }
      await sendMediaPayload(JSON.stringify(result.bodyPayload));
    } finally {
      setMediaSending(false);
    }
  }

  function handleImagePress(): void {
    if (Platform.OS === "ios") {
      ActionSheetIOS.showActionSheetWithOptions(
        { options: [Copy.media.camera, Copy.media.photoLibrary, Copy.alerts.cancel], cancelButtonIndex: 2 },
        (idx) => {
          if (idx === 0) void handleCameraCapture();
          if (idx === 1) void handleImageSend();
        },
      );
    } else {
      void handleImageSend();
    }
  }

  async function handleVoiceStart(): Promise<void> {
    feedback.tap();
    const status = await startVoiceRecording();
    if (status === "permission_denied") {
      setToast({ message: Copy.media.micPermissionDenied, kind: "error" });
      return;
    }
    if (status === "error") {
      setToast({ message: Copy.media.recordFailed, kind: "error" });
      return;
    }
    setVoiceRecording(true);
  }

  async function handleVoiceStop(): Promise<void> {
    if (!voiceRecording) return;
    setVoiceRecording(false);
    setMediaSending(true);
    feedback.tap();

    try {
      const result = await stopAndSendVoice();
      if (!result.ok) {
        if (result.reason === "too_short") {
          setToast({ message: Copy.media.voiceTooShort, kind: "error" });
        } else if (result.reason === "upload_failed") {
          setToast({ message: Copy.media.uploadFailed, kind: "error" });
        }
        return;
      }
      await sendMediaPayload(JSON.stringify(result.bodyPayload));
    } finally {
      setMediaSending(false);
    }
  }

  function handleVoiceCancel(): void {
    if (!voiceRecording) return;
    setVoiceRecording(false);
    void cancelVoiceRecording();
  }

  const handleCopyFailedMessage = useCallback(
    async (messageText: string): Promise<void> => {
      feedback.selection();
      try {
        await Clipboard.setStringAsync(messageText);
        setToast({ message: Copy.chat.messageCopied, kind: "success" });
      } catch {
        setToast({ message: Copy.chat.couldntCopyMessage, kind: "error" });
      }
    },
    [],
  );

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
    const becameConnected = prev !== "connected" && next === "connected";

    if (becameConnected && !hasShownSecureMomentRef.current) {
      hasShownSecureMomentRef.current = true;
      sound.playJoinChime();
      feedback.success();
      showSecureNotice();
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

  // Animate input focus ring: border color interpolates from subtle → accent
  React.useEffect(() => {
    Animated.timing(inputFocusAnim, {
      toValue: isComposerFocused ? 1 : 0,
      duration: reduceMotion ? 0 : 160,
      easing: Easing.out(Easing.quad),
      useNativeDriver: false, // borderColor requires non-native driver
    }).start();
  }, [inputFocusAnim, isComposerFocused, reduceMotion]);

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
    () => props.messages.some((m) => m.bodyType === MessageBodyType.E2EE),
    [props.messages],
  );

  // Keep a small comfortable gap above the composer.
  const listBottomPad = LIST_BOTTOM_GAP;
  const keyboardVerticalOffset = Platform.OS === "ios" ? insets.top : 0;

  type ConfirmKind = "delete" | "panic" | "disconnect" | "block";

  const [confirmOpen, setConfirmOpen] = useState(false);
  const [confirmBusy, setConfirmBusy] = useState(false);
  const [confirmKind, setConfirmKind] = useState<ConfirmKind>("delete");
  const [confirmDeleteId, setConfirmDeleteId] = useState<UUID | null>(null);
  const [panicConfirmStep, setPanicConfirmStep] = useState(0);

  const [chatActionsOpen, setChatActionsOpen] = useState(false);
  const [reportOpen, setReportOpen] = useState(false);
  const [reportPreview, setReportPreview] = useState<ReadonlyArray<ReportPreviewMessage>>([]);
  const [reportSubmitting, setReportSubmitting] = useState(false);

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

  const openConfirmBlock = useCallback((): void => {
    setConfirmKind("block");
    setConfirmDeleteId(null);
    setPanicConfirmStep(0);
    setConfirmOpen(true);
  }, []);

  const openReportSheet = useCallback((): void => {
    setReportPreview(props.onGetReportPreview?.() ?? []);
    setReportOpen(true);
  }, [props]);

  const handleSubmitReport = useCallback(
    (input: { category: ReportCategory; note?: string }): void => {
      if (reportSubmitting) return;
      setReportSubmitting(true);
      void (async () => {
        try {
          const result = await props.onSubmitReport?.({
            ...input,
            messages: reportPreview,
          });
          if (result) {
            setReportOpen(false);
            setToast({ message: Copy.chat.reportSuccessToast, kind: "success" });
          } else {
            setToast({ message: Copy.chat.reportFailedToast, kind: "error" });
          }
        } catch {
          setToast({ message: Copy.chat.reportFailedToast, kind: "error" });
        } finally {
          setReportSubmitting(false);
        }
      })();
    },
    [props, reportPreview, reportSubmitting],
  );

  const openSafetyNumberSheet = useCallback((): void => {
    setSafetyNumberState({ kind: "loading" });
    setSafetyNumberOpen(true);
    void (async () => {
      if (!props.onGetSafetyNumber) {
        setSafetyNumberState({ kind: "unavailable" });
        return;
      }
      try {
        const result = await props.onGetSafetyNumber();
        if (!result) {
          setSafetyNumberState({ kind: "unavailable" });
        } else if (result.changed) {
          setSafetyNumberState({ kind: "changed", number: result.number });
        } else {
          setSafetyNumberState({ kind: "ok", number: result.number });
        }
      } catch {
        setSafetyNumberState({ kind: "unavailable" });
      }
    })();
  }, [props]);

  const handleOpenSecuritySheet = useCallback((): void => {
    feedback.selection();
    const options = [
      Copy.chat.encryptionOn,
      Copy.chat.verifyIdentity,
      Copy.alerts.cancel,
    ];
    const cancelButtonIndex = 2;

    if (Platform.OS === "ios") {
      ActionSheetIOS.showActionSheetWithOptions(
        {
          options,
          cancelButtonIndex,
          title: Copy.chat.securityTitle,
          message: Copy.chat.securityMessage,
        },
        (selectedIndex) => {
          if (selectedIndex === 1) openSafetyNumberSheet();
        },
      );
      return;
    }

    Alert.alert(
      Copy.chat.securityTitle,
      Copy.chat.securityMessage,
      [
        {
          text: Copy.chat.verifyIdentity,
          onPress: openSafetyNumberSheet,
        },
        { text: Copy.chat.ok, style: "cancel" },
      ],
      { cancelable: true },
    );
  }, [openSafetyNumberSheet]);

  const handleOpenOverflowMenu = useCallback((): void => {
    feedback.selection();
    setChatActionsOpen(true);
  }, []);

  const handleChatAction = useCallback(
    (action: ChatAction): void => {
      setChatActionsOpen(false);
      if (action === "report") openReportSheet();
      if (action === "disconnect") openConfirmDisconnect();
      if (action === "block") openConfirmBlock();
      if (action === "panicWipe") openConfirmPanic();
    },
    [openConfirmBlock, openConfirmDisconnect, openConfirmPanic, openReportSheet],
  );

  async function runConfirm(): Promise<void> {
    if (confirmBusy) return;
    setConfirmBusy(true);
    let shouldCloseSheet = true;

    try {
      if (confirmKind === "delete") {
        if (!confirmDeleteId) return;
        await props.onDelete(confirmDeleteId);
        setToast({ message: Copy.chat.messageDeleted, kind: "success" });
        return;
      }

      if (confirmKind === "panic") {
        if (panicConfirmStep === 0) {
          feedback.mediumTap();
          setPanicConfirmStep(1);
          setToast({
            message: Copy.chat.panicConfirmToast,
            kind: "error",
          });
          shouldCloseSheet = false;
          return;
        }
        feedback.warning();
        sound.playWipeTick();
        // Close the sheet first so the scanline animation is visible
        setConfirmOpen(false);
        setPanicConfirmStep(0);
        shouldCloseSheet = false;
        // Animation fires first; onPanicWipe (screen transition) fires in the callback
        startWipeAnimation(() => {
          props.onPanicWipe();
        });
        return;
      }

      if (confirmKind === "disconnect") {
        await runDisconnectWithGoodbye();
        return;
      }

      if (confirmKind === "block") {
        await props.onBlockChat?.();
        return;
      }

    } catch (err) {
      if (confirmKind === "delete" && isDeleteCapabilityMissingError(err)) {
        setToast({
          message: Copy.chat.cannotDeleteOnThisDevice,
          kind: "error",
        });
      } else if (confirmKind === "delete") {
        setToast({ message: Copy.chat.deleteFailed, kind: "error" });
      } else {
        setToast({ message: Copy.chat.actionFailed, kind: "error" });
      }
    } finally {
      setConfirmBusy(false);
      if (shouldCloseSheet) {
        setConfirmOpen(false);
        setConfirmDeleteId(null);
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

  const handleCopyFailedFromList = useCallback(
    (messageText: string): void => {
      void handleCopyFailedMessage(messageText);
    },
    [handleCopyFailedMessage],
  );

  const handleShareFromList = useCallback((): void => {
    void handleShareChatId();
  }, [handleShareChatId]);

  const handleCopyChatIdFromList = useCallback((): void => {
    void Clipboard.setStringAsync(props.chatId).catch(() => null);
    setToast({ message: Copy.chat.chatIdCopied, kind: "success" });
  }, [props.chatId]);

  const handleMessageInfoFromList = useCallback((infoText: string): void => {
    setToast({ message: infoText, kind: "success" });
  }, []);

  return (
    <SafeAreaView style={styles.safe} edges={["top", "left", "right"]}>
      <Toast
        toast={toast}
        onHidden={() => setToast(null)}
        position="top"
        topOffset={headerHeight + SR.S1}
      />

      <KeyboardAvoidingView
        style={styles.root}
        enabled
        behavior={Platform.OS === "ios" ? "padding" : "height"}
        keyboardVerticalOffset={keyboardVerticalOffset}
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
              onCopyChatId={() => {
                setToast({ message: Copy.chat.chatIdCopied, kind: "success" });
              }}
              reduceMotion={reduceMotion}
              e2eeActive={hasE2eeV2Message}
              securePillVariant={hasE2eeV2Message ? "secured" : undefined}
            />
          </View>

          {props.connectionStatus !== "connected" ? (
            <View style={styles.connectionBanner}>
              <Text style={styles.connectionBannerText}>
                {props.connectionStatus === "connecting"
                  ? Copy.chat.connectingBanner
                  : props.connectionStatus === "error"
                    ? Copy.chat.errorBanner
                    : Copy.chat.offlineBanner}
              </Text>
              {props.connectionStatus !== "connecting" &&
              props.onRetryConnection ? (
                <PressableScale
                  accessibilityRole="button"
                  accessibilityLabel={A11Y.labels.retryConnection}
                  accessibilityHint={A11Y.hints.retryConnection}
                  onPress={handleRetryConnection}
                  disabled={retryingConnection}
                  style={[
                    styles.connectionRetryBtn,
                    retryingConnection
                      ? styles.connectionRetryBtnDisabled
                      : null,
                  ]}
                >
                  <Text style={styles.connectionRetryBtnText}>
                    {retryingConnection ? Copy.chat.retrying : Copy.app.retry}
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
              <Animated.View style={[styles.secureNoticePill, { overflow: "hidden" }]}>
                <Text style={styles.secureNoticeText}>
                  {Copy.chat.secureSessionEstablished}
                </Text>
                <Animated.View
                  pointerEvents="none"
                  style={[
                    styles.shimmer,
                    { transform: [{ translateX: shimmerTranslateX }] },
                  ]}
                />
              </Animated.View>
            </Animated.View>
          ) : null}

          <View
            style={styles.messageListWrap}
            onLayout={(e) => {
              setMessageListHeight(e.nativeEvent.layout.height);
            }}
          >
            <StatusRibbon
              kind={props.connectionStatus === "error" ? "error" : "warning"}
              message={
                props.connectionStatus === "connecting"
                  ? Copy.chat.connectingBanner
                  : props.connectionStatus === "error"
                    ? Copy.chat.errorBanner
                    : Copy.chat.offlineBanner
              }
              visible={props.connectionStatus !== "connected"}
              onPress={
                props.connectionStatus !== "connecting" && props.onRetryConnection
                  ? handleRetryConnection
                  : undefined
              }
            />
            <ChatMessageList
              rows={merged}
              deviceId={props.deviceId}
              chatId={props.chatId}
              decryptionFailedIds={props.decryptionFailedIds}
              burnedIds={props.burnedIds}
              listPaddingBottom={listBottomPad}
              peerSeenMessageId={props.peerSeenMessageId ?? null}
              onSendReadReceipt={props.onSendReadReceipt}
              onShareChatId={handleShareFromList}
              onCopyChatId={handleCopyChatIdFromList}
              onRequestDelete={handleRequestDelete}
              onCopyFailedMessage={handleCopyFailedFromList}
              onShowMessageInfo={handleMessageInfoFromList}
            />

            {!reduceMotion && isWiping && messageListHeight > 0 ? (
              <ScanlineWipe
                progress={wipeProgress}
                height={messageListHeight}
              />
            ) : null}
          </View>

          {/* Typing indicator — shown above the composer when peer is typing */}
          {props.isPeerTyping && !reduceMotion ? (
            <TypingIndicator style={styles.typingIndicator} />
          ) : null}

          {/* Telegram-style composer — starts at one line, grows row by row up to
              COMPOSER_MAX_H, then scrolls internally. The bar tracks the keyboard
              via composerPadStyle (Reanimated) so it slides up/down on the UI thread. */}
          <Reanimated.View
            style={[styles.composer, composerPadStyle]}
          >
            <View style={styles.composerRow}>
              {/* Input shell — Animated.View drives the smooth focus border transition. */}
              <Animated.View
                style={[
                  styles.inputShell,
                  {
                    borderColor: inputFocusAnim.interpolate({
                      inputRange: [0, 1],
                      outputRange: [tokens.dividerSubtle, C.fg],
                    }),
                  },
                ]}
              >
                <TextInput
                  ref={(r) => {
                    inputRef.current = r;
                  }}
                  value={text}
                  onChangeText={(t) => {
                    const trimmed = t.slice(0, MAX_MESSAGE_LEN);
                    setText(trimmed);
                    if (trimmed.length > 0) {
                      if (typingDebounceRef.current)
                        clearTimeout(typingDebounceRef.current);
                      typingDebounceRef.current = setTimeout(() => {
                        props.onTypingStart?.();
                        typingDebounceRef.current = null;
                      }, 500);
                    } else {
                      if (typingDebounceRef.current) {
                        clearTimeout(typingDebounceRef.current);
                        typingDebounceRef.current = null;
                      }
                      props.onTypingStop?.();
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
                  // scrollEnabled flips to true once content reaches COMPOSER_MAX_H.
                  scrollEnabled={composerScrollEnabled}
                  onContentSizeChange={(e) => {
                    const h = e.nativeEvent.contentSize?.height ?? 0;
                    // Guard against spurious 0-height events on mount.
                    if (h < 1) return;
                    const next = Math.max(
                      COMPOSER_MIN_H,
                      Math.min(COMPOSER_MAX_H, h),
                    );
                    if (next !== inputHeight) setInputHeight(next);
                  }}
                  onSelectionChange={() => {
                    if (!composerScrollEnabled) return;
                    requestAnimationFrame(() => {
                      inputRef.current?.scrollToEnd?.({ animated: false });
                    });
                  }}
                  onFocus={() => setIsComposerFocused(true)}
                  onBlur={() => {
                    setIsComposerFocused(false);
                    if (typingDebounceRef.current) {
                      clearTimeout(typingDebounceRef.current);
                      typingDebounceRef.current = null;
                    }
                    props.onTypingStop?.();
                  }}
                  style={[
                    styles.input,
                    // iOS: NEVER set explicit height on a multiline TextInput with
                    // scrollEnabled=false — iOS clamps contentSize to the frame,
                    // so onContentSizeChange always reports the current height and
                    // the input never grows. Use minHeight/maxHeight instead and
                    // let UITextView grow naturally.
                    // Android: explicit height tracking via onContentSizeChange
                    // is required because maxHeight alone is unreliable there.
                    Platform.OS === "ios"
                      ? { minHeight: COMPOSER_MIN_H, maxHeight: COMPOSER_MAX_H }
                      : { height: composerScrollEnabled ? COMPOSER_MAX_H : inputHeight },
                  ]}
                />
                {/* Character counter — absolute overlay, bottom-right of shell.
                    Fades in when focused or approaching the limit. */}
                <Animated.Text
                  pointerEvents="none"
                  style={[styles.composerCounter, { opacity: counterOpacity }]}
                >
                  {remaining}
                </Animated.Text>
              </Animated.View>

              {/* Image attachment */}
              <PressableScale
                accessibilityRole="button"
                accessibilityLabel="Send image"
                onPress={handleImagePress}
                disabled={mediaSending || voiceRecording}
                style={styles.burnBtn}
              >
                <MaterialIcons
                  name="image"
                  size={IconSizes.md}
                  color={mediaSending ? C.muted : C.muted}
                />
              </PressableScale>

              {/* Hold-to-record voice */}
              <PressableScale
                accessibilityRole="button"
                accessibilityLabel={voiceRecording ? "Release to send voice message" : "Hold to record voice message"}
                onPressIn={() => void handleVoiceStart()}
                onPressOut={() => void handleVoiceStop()}
                onLongPress={handleVoiceCancel}
                delayLongPress={5000}
                disabled={mediaSending}
                style={[styles.burnBtn, voiceRecording && styles.burnBtnActive]}
              >
                <MaterialIcons
                  name={voiceRecording ? "stop" : "mic"}
                  size={IconSizes.md}
                  color={voiceRecording ? tokens.gradientEmber[0] : C.muted}
                />
              </PressableScale>

              {/* Burn-after-reading toggle */}
              <PressableScale
                accessibilityRole="button"
                accessibilityLabel={burnMode ? Copy.chat.burnAfterReadingOn : Copy.chat.burnAfterReadingOff}
                accessibilityState={{ selected: burnMode }}
                onPress={() => setBurnMode((v) => !v)}
                style={[styles.burnBtn, burnMode && styles.burnBtnActive]}
              >
                <MaterialIcons
                  name="local-fire-department"
                  size={IconSizes.md}
                  color={burnMode ? tokens.gradientEmber[0] : C.muted}
                />
              </PressableScale>

              {/* Send button — sendReadyScale on canSend, sendSuccessScale on dispatch */}
              <Animated.View
                style={
                  reduceMotion
                    ? undefined
                    : { transform: [{ scale: sendReadyScale }, { scale: sendSuccessScale }] }
                }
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
                    styles.sendBtn,
                    canSend ? styles.sendBtnActive : styles.sendBtnIdle,
                  ]}
                >
                  {canSend ? (
                    <LinearGradient
                      colors={tokens.gradientEmber}
                      start={{ x: 0, y: 0 }}
                      end={{ x: 1, y: 1 }}
                      style={styles.sendBtnGradient}
                    >
                      <MaterialIcons name="send" size={IconSizes.md} color={C.text1} />
                    </LinearGradient>
                  ) : (
                    <MaterialIcons name="send" size={IconSizes.md} color={C.muted} />
                  )}
                </PressableScale>
              </Animated.View>
            </View>
          </Reanimated.View>
        </Animated.View>
      </KeyboardAvoidingView>

      <ConfirmSheet
        visible={confirmOpen}
        danger={confirmKind === "panic" || confirmKind === "delete" || confirmKind === "block"}
        disabled={confirmBusy}
        confirmAccessibilityLabel={
          confirmKind === "panic" || confirmKind === "delete" || confirmKind === "block"
            ? A11Y.labels.destructiveConfirm
            : undefined
        }
        cancelAccessibilityLabel={
          confirmKind === "panic" || confirmKind === "delete" || confirmKind === "block"
            ? A11Y.labels.destructiveCancel
            : undefined
        }
        title={
          confirmKind === "delete"
            ? Copy.chat.deleteMessageTitle
            : confirmKind === "panic"
              ? Copy.chat.wipeChatTitle
              : confirmKind === "block"
                ? Copy.block.confirmTitle
                : Copy.chat.disconnectTitle
        }
        message={
          confirmKind === "delete"
            ? Copy.chat.deleteMessageBody
            : confirmKind === "panic"
              ? panicConfirmStep === 0
                ? Copy.chat.wipeChatBodyStepOne
                : Copy.chat.wipeChatBodyStepTwo
              : confirmKind === "block"
                ? Copy.block.confirmBody
                : Copy.chat.disconnectBody
        }
        cancelText={Copy.alerts.cancel}
        confirmText={
          confirmKind === "delete"
            ? Copy.chat.deleteMessageConfirm
            : confirmKind === "panic"
              ? panicConfirmStep === 0
                ? Copy.actions.continue
                : Copy.chat.wipeChatConfirm
              : confirmKind === "block"
                ? Copy.block.confirmAction
                : Copy.chat.disconnect
        }
        onCancel={() => {
          if (confirmBusy) return;
          setConfirmOpen(false);
          setConfirmDeleteId(null);
          setPanicConfirmStep(0);
        }}
        onConfirm={() => void runConfirm()}
      />
      <SafetyNumberSheet
        visible={safetyNumberOpen}
        onClose={() => setSafetyNumberOpen(false)}
        state={safetyNumberState}
      />
      <ChatActionsSheet
        visible={chatActionsOpen}
        onClose={() => setChatActionsOpen(false)}
        onSelect={handleChatAction}
      />
      <ReportSheet
        visible={reportOpen}
        onClose={() => {
          if (reportSubmitting) return;
          setReportOpen(false);
        }}
        messages={reportPreview}
        submitting={reportSubmitting}
        onSubmit={handleSubmitReport}
      />
    </SafeAreaView>
  );
}
