import type { ChatId, ChatTtlOption } from "@brnr/contracts";
import { isValidChatId } from "@brnr/contracts";
import { MaterialIcons } from "@expo/vector-icons";
import React, { useMemo, useState } from "react";
import {
    Animated,
    ScrollView,
    StyleSheet,
    Text,
    View
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { AmbientBackground } from "../components/ambient/AmbientBackground";
import { PressableScale } from "../components/PressableScale";
import { useChatIdAvailability } from "../hooks/useChatIdAvailability";
import { useClipboardChatId } from "../hooks/useClipboardChatId";
import { useReduceMotion } from "../hooks/useReduceMotion";
import { A11Y } from "../styles/accessibility";
import { IconHitSlop, IconSizes, ICON_TOUCH_TARGET } from "../styles/icons";
import { Copy } from "../styles/microcopy";
import { getDuration, MotionCurves, MotionDurations } from "../styles/motion";
import { rf, rlh, rs } from "../styles/scale";
import { SR } from "../styles/spacing";
import { fonts, R, type MatrixColors } from "../styles/theme";
import type { SemanticTokens } from "../styles/tokens";
import { T } from "../styles/typography";
import { useAppTheme } from "../theme/AppThemeContext";
import { generateChatId } from "../utils/chatId";
import { feedback } from "../utils/feedback";
import { StartChatForm } from "./start/StartChatForm";

type Props = Readonly<{
  initialChatId?: string;
  onConnect: (chatId: ChatId, ttl?: ChatTtlOption) => void;
  actionsDisabled?: boolean;
  statusText?: string;
  onOpenOnboardingInfo: () => void;
  onOpenSettings: () => void;
  randomChatAvailable?: boolean;
  onRandomChat?: () => void;
}>;

export function StartChatScreen(props: Props): React.ReactElement {
  const { colors: C, tokens } = useAppTheme();
  const { reduceMotion } = useReduceMotion();
  const styles = React.useMemo(() => createStyles(C, tokens), [C, tokens]);

  const [chatId, setChatId] = useState(props.initialChatId ?? "");
  const [touched, setTouched] = useState(false);
  const [selectedTtl, setSelectedTtl] = useState<ChatTtlOption>("24h");
  const { clipboardChatId, hasValidClipboardChatId } = useClipboardChatId();

  const normalizedChatId = useMemo(() => chatId.trim().toLowerCase(), [chatId]);
  const isValid = useMemo(() => isValidChatId(normalizedChatId), [normalizedChatId]);
  const hasInput = normalizedChatId.length > 0;
  const showPasteAffordance =
    hasValidClipboardChatId && !hasInput && clipboardChatId !== normalizedChatId;
  const availabilityStatus = useChatIdAvailability(isValid ? normalizedChatId : null);
  const joinDisabled =
    Boolean(props.actionsDisabled) || !isValid || availabilityStatus === "full";
  const createDisabled = Boolean(props.actionsDisabled);

  const wordmarkOpacity = React.useRef(new Animated.Value(0)).current;
  const wordmarkY = React.useRef(new Animated.Value(rs(16))).current;
  const taglineOpacity = React.useRef(new Animated.Value(0)).current;
  const taglineY = React.useRef(new Animated.Value(rs(12))).current;
  const formOpacity = React.useRef(new Animated.Value(0)).current;
  const formY = React.useRef(new Animated.Value(rs(20))).current;
  const hasAnimated = React.useRef(false);

  React.useEffect(() => {
    if (hasAnimated.current) return;
    hasAnimated.current = true;

    if (reduceMotion) {
      wordmarkOpacity.setValue(1);
      wordmarkY.setValue(0);
      taglineOpacity.setValue(1);
      taglineY.setValue(0);
      formOpacity.setValue(1);
      formY.setValue(0);
      return;
    }

    const dur = getDuration(MotionDurations.slow, reduceMotion);
    const ease = MotionCurves.out;

    Animated.stagger(80, [
      Animated.parallel([
        Animated.timing(wordmarkOpacity, { toValue: 1, duration: dur, easing: ease, useNativeDriver: true }),
        Animated.timing(wordmarkY, { toValue: 0, duration: dur, easing: ease, useNativeDriver: true }),
      ]),
      Animated.parallel([
        Animated.timing(taglineOpacity, { toValue: 1, duration: dur, easing: ease, useNativeDriver: true }),
        Animated.timing(taglineY, { toValue: 0, duration: dur, easing: ease, useNativeDriver: true }),
      ]),
      Animated.parallel([
        Animated.timing(formOpacity, { toValue: 1, duration: getDuration(MotionDurations.slow + 60, reduceMotion), easing: ease, useNativeDriver: true }),
        Animated.timing(formY, { toValue: 0, duration: getDuration(MotionDurations.slow + 60, reduceMotion), easing: ease, useNativeDriver: true }),
      ]),
    ]).start();
  }, [
    formOpacity, formY, reduceMotion,
    taglineOpacity, taglineY,
    wordmarkOpacity, wordmarkY,
  ]);

  function handleCreate(): void {
    if (createDisabled) return;
    feedback.tap();
    const id = generateChatId();
    props.onConnect(id, selectedTtl);
  }

  function handleJoin(): void {
    if (joinDisabled) return;
    props.onConnect(normalizedChatId);
  }

  function handlePasteChatId(): void {
    if (!clipboardChatId || props.actionsDisabled) return;
    feedback.tap();
    setChatId(clipboardChatId);
    setTouched(true);
  }

  return (
    <SafeAreaView style={styles.safe} edges={["top", "bottom"]}>
      <View style={styles.root}>
        <AmbientBackground />

        <View style={styles.topRow}>
          <PressableScale
            accessibilityRole="button"
            accessibilityLabel={A11Y.labels.howItWorks}
            accessibilityHint={A11Y.hints.howItWorks}
            onPress={props.onOpenOnboardingInfo}
            hitSlop={IconHitSlop.comfortable}
            style={styles.utilBtn}
          >
            <MaterialIcons name="help-outline" size={IconSizes.md} color={C.muted} />
          </PressableScale>

          <PressableScale
            accessibilityRole="button"
            accessibilityLabel={A11Y.labels.openSettings}
            accessibilityHint={A11Y.hints.openSettings}
            onPress={props.onOpenSettings}
            hitSlop={IconHitSlop.comfortable}
            style={styles.utilBtn}
          >
            <MaterialIcons name="settings" size={IconSizes.md} color={C.muted} />
          </PressableScale>
        </View>

        <ScrollView
          contentContainerStyle={styles.scrollContent}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="interactive"
          showsVerticalScrollIndicator={false}
        >
          <Animated.View
            style={[
              styles.heroBlock,
              { opacity: wordmarkOpacity, transform: [{ translateY: wordmarkY }] },
            ]}
          >
            <Text style={styles.wordmark}>{Copy.app.brand}</Text>
            <View style={styles.wordmarkRule} />
          </Animated.View>

          <Animated.View
            style={[
              styles.taglineBlock,
              { opacity: taglineOpacity, transform: [{ translateY: taglineY }] },
            ]}
          >
            <Text style={styles.tagline}>{Copy.start.tagline}</Text>
          </Animated.View>

          <Animated.View
            style={[
              styles.formBlock,
              { opacity: formOpacity, transform: [{ translateY: formY }] },
            ]}
          >
            <StartChatForm
              chatId={chatId}
              touched={touched}
              hasInput={hasInput}
              isValid={isValid}
              availabilityStatus={availabilityStatus}
              actionsDisabled={Boolean(props.actionsDisabled)}
              joinDisabled={joinDisabled}
              createDisabled={createDisabled}
              showPasteAffordance={showPasteAffordance}
              statusText={props.statusText}
              randomChatAvailable={props.randomChatAvailable ?? false}
              selectedTtl={selectedTtl}
              onRandomChat={props.onRandomChat}
              onPasteChatId={handlePasteChatId}
              onChatIdChange={(value) => {
                setChatId(value.toLowerCase());
                setTouched(true);
              }}
              onJoin={handleJoin}
              onCreate={handleCreate}
              onTtlChange={setSelectedTtl}
            />
          </Animated.View>
        </ScrollView>
      </View>
    </SafeAreaView>
  );
}

function createStyles(
  C: MatrixColors,
  tokens: SemanticTokens,
): ReturnType<typeof StyleSheet.create> {
  return StyleSheet.create({
    safe: { flex: 1, backgroundColor: C.bg },
    root: { flex: 1, backgroundColor: C.bg },
    scrollContent: {
      flexGrow: 1,
      paddingHorizontal: SR.S4,
      paddingTop: rs(88),
      paddingBottom: SR.S5,
      justifyContent: "center",
    },
    topRow: {
      position: "absolute",
      top: rs(12),
      right: SR.S4,
      flexDirection: "row",
      alignItems: "center",
      gap: SR.S1,
      zIndex: 10,
    },
    utilBtn: {
      width: ICON_TOUCH_TARGET,
      height: ICON_TOUCH_TARGET,
      borderRadius: R.pill,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: tokens.surface1,
      borderWidth: 1,
      borderColor: tokens.dividerSubtle,
    },
    heroBlock: {
      alignItems: "center",
      marginBottom: SR.S3,
    },
    wordmark: {
      fontFamily: fonts.extrabold,
      fontSize: rf(60),
      lineHeight: rlh(60, 64),
      letterSpacing: 12,
      color: C.fg,
      // ember orange wordmark — the one place fg dominates
      includeFontPadding: false,
      marginRight: -12,
    },
    wordmarkRule: {
      marginTop: rs(10),
      width: rs(40),
      height: 1,
      backgroundColor: tokens.borderAccent,
    },
    taglineBlock: {
      alignItems: "center",
      marginBottom: SR.S5,
    },
    tagline: {
      ...T.meta(C),
      color: C.muted,
      letterSpacing: 0.8,
      textAlign: "center",
      fontSize: rf(12),
      fontFamily: fonts.medium,
    },
    formBlock: {
      width: "100%",
    },
  });
}
