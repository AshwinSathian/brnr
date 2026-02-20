import type { ChatId } from "@brnr/contracts";
import { isValidChatId } from "@brnr/contracts";
import { MaterialIcons } from "@expo/vector-icons";
import React, { useMemo, useState } from "react";
import { ScrollView, StyleSheet, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { AmbientBackground } from "../components/ambient/AmbientBackground";
import { PressableScale } from "../components/PressableScale";
import { useClipboardChatId } from "../hooks/useClipboardChatId";
import { A11Y } from "../styles/accessibility";
import { ICON_TOUCH_TARGET, IconHitSlop, IconSizes } from "../styles/icons";
import { Copy } from "../styles/microcopy";
import { S } from "../styles/spacing";
import { R, type MatrixColors } from "../styles/theme";
import { T } from "../styles/typography";
import { useAppTheme } from "../theme/AppThemeContext";
import { generateChatId } from "../utils/chatId";
import { feedback } from "../utils/feedback";
import { StartChatForm } from "./start/StartChatForm";

type Props = Readonly<{
  initialChatId?: string;
  onConnect: (chatId: ChatId) => void;
  actionsDisabled?: boolean;
  statusText?: string;
  onOpenOnboardingInfo: () => void;
  onOpenSettings: () => void;
}>;

export function StartChatScreen(props: Props): React.ReactElement {
  const { colors: C } = useAppTheme();
  const styles = React.useMemo(() => createStyles(C), [C]);
  const [chatId, setChatId] = useState(props.initialChatId ?? "");
  const [touched, setTouched] = useState(false);
  const { clipboardChatId, hasValidClipboardChatId } = useClipboardChatId();

  const normalizedChatId = useMemo(() => chatId.trim().toLowerCase(), [chatId]);
  const isValid = useMemo(
    () => isValidChatId(normalizedChatId),
    [normalizedChatId],
  );
  const hasInput = normalizedChatId.length > 0;
  const showPasteAffordance =
    hasValidClipboardChatId &&
    !hasInput &&
    clipboardChatId !== normalizedChatId;
  const joinDisabled = Boolean(props.actionsDisabled) || !isValid;
  const createDisabled = Boolean(props.actionsDisabled);

  function handleCreate(): void {
    if (createDisabled) return;
    feedback.tap();
    const id = generateChatId();
    props.onConnect(id);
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
            style={styles.helpBtn}
          >
            <MaterialIcons name="help" size={IconSizes.md} color={C.fg} />
          </PressableScale>

          <PressableScale
            accessibilityRole="button"
            accessibilityLabel={A11Y.labels.openSettings}
            accessibilityHint={A11Y.hints.openSettings}
            onPress={props.onOpenSettings}
            hitSlop={IconHitSlop.comfortable}
            style={styles.iconBtn}
          >
            <MaterialIcons name="settings" size={IconSizes.md} color={C.fg} />
          </PressableScale>
        </View>
        <ScrollView
          contentContainerStyle={styles.scrollContent}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="interactive"
          showsVerticalScrollIndicator={false}
        >
          <Text style={styles.brandMark}>BRNR</Text>
          <Text style={styles.h1}>Start a private chat</Text>
          <Text style={styles.subtitle}>{Copy.start.subtitle}</Text>
          <Text style={styles.microcopy}>
            No accounts. Share a Chat ID and start talking.
          </Text>

          <StartChatForm
            chatId={chatId}
            touched={touched}
            hasInput={hasInput}
            isValid={isValid}
            actionsDisabled={Boolean(props.actionsDisabled)}
            joinDisabled={joinDisabled}
            createDisabled={createDisabled}
            showPasteAffordance={showPasteAffordance}
            statusText={props.statusText}
            onPasteChatId={handlePasteChatId}
            onChatIdChange={(value) => {
              setChatId(value.toLowerCase());
              setTouched(true);
            }}
            onJoin={handleJoin}
            onCreate={handleCreate}
          />
        </ScrollView>
      </View>
    </SafeAreaView>
  );
}

function createStyles(C: MatrixColors): ReturnType<typeof StyleSheet.create> {
  return StyleSheet.create({
    safe: { flex: 1, backgroundColor: C.bg },
    root: {
      flex: 1,
      backgroundColor: C.bg,
    },
    scrollContent: {
      flexGrow: 1,
      paddingHorizontal: S.S4,
      paddingTop: S.S7,
      paddingBottom: S.S4,
      justifyContent: "center",
    },
    topRow: {
      position: "absolute",
      top: S.S3,
      left: S.S4,
      right: S.S4,
      flexDirection: "row",
      justifyContent: "space-between",
      alignItems: "center",
      zIndex: 2,
    },
    helpBtn: {
      minHeight: 44,
      borderWidth: 1,
      borderColor: C.border,
      borderRadius: R.pill,
      backgroundColor: C.panel,
      paddingHorizontal: S.S3,
      paddingVertical: S.S2,
    },
    helpBtnText: {
      ...T.labelCaps(C),
    },
    iconBtn: {
      width: ICON_TOUCH_TARGET,
      height: ICON_TOUCH_TARGET,
      borderRadius: R.pill,
      alignItems: "center",
      justifyContent: "center",
      borderWidth: 1,
      borderColor: C.border,
      backgroundColor: C.panel,
    },
    brandMark: {
      ...T.caption(C),
      color: C.muted,
      textAlign: "center",
      marginBottom: S.S2,
      letterSpacing: 1.4,
    },
    h1: {
      ...T.title(C),
      marginBottom: S.S2,
      textAlign: "center",
    },
    subtitle: {
      ...T.body(C),
      textAlign: "center",
      marginBottom: S.S2,
      paddingHorizontal: S.S4,
    },
    microcopy: {
      ...T.caption(C),
      textAlign: "center",
      marginBottom: S.S5,
      paddingHorizontal: S.S5,
    },
  });
}
