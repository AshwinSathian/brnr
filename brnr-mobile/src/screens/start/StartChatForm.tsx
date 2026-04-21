import { MaterialIcons } from "@expo/vector-icons";
import React from "react";
import { StyleSheet, Text, TextInput, View } from "react-native";
import { PressableScale } from "../../components/PressableScale";
import { A11Y } from "../../styles/accessibility";
import { sx } from "../../styles/compose";
import { Copy } from "../../styles/microcopy";
import { rf, rs } from "../../styles/scale";
import { SR } from "../../styles/spacing";
import { fonts, R, type MatrixColors } from "../../styles/theme";
import type { SemanticTokens } from "../../styles/tokens";
import { T } from "../../styles/typography";
import { useAppTheme } from "../../theme/AppThemeContext";

type Props = Readonly<{
  chatId: string;
  touched: boolean;
  hasInput: boolean;
  isValid: boolean;
  actionsDisabled: boolean;
  joinDisabled: boolean;
  createDisabled: boolean;
  showPasteAffordance: boolean;
  statusText?: string;
  randomChatAvailable: boolean;
  onPasteChatId: () => void;
  onChatIdChange: (value: string) => void;
  onJoin: () => void;
  onCreate: () => void;
  onRandomChat?: () => void;
}>;

export function StartChatForm(props: Props): React.ReactElement {
  const { colors: C, tokens } = useAppTheme();
  const styles = React.useMemo(() => createStyles(C, tokens), [C, tokens]);
  const [isInputFocused, setIsInputFocused] = React.useState(false);
  const showValidationHint = props.hasInput && !props.actionsDisabled;
  const isInputInvalid = props.touched && props.hasInput && !props.isValid;
  const validationText = props.isValid
    ? Copy.start.chatIdValidHint
    : Copy.start.chatIdInvalidHint;

  return (
    <>
      <PressableScale
        accessibilityRole="button"
        accessibilityLabel={A11Y.labels.startNewChat}
        accessibilityHint={A11Y.hints.startNewChat}
        onPress={props.onCreate}
        disabled={props.createDisabled}
        haptic="light"
        sound="tap"
        enableGlow
        glowStyle="soft"
        style={sx(styles.primaryBtn, props.createDisabled ? styles.btnDisabled : null)}
      >
        <Text style={styles.primaryBtnText}>{Copy.actions.startNewChat}</Text>
      </PressableScale>

      {props.randomChatAvailable && props.onRandomChat ? (
        <PressableScale
          accessibilityRole="button"
          accessibilityLabel={Copy.randomChat.buttonLabel}
          onPress={props.onRandomChat}
          disabled={props.actionsDisabled}
          haptic="light"
          sound="tap"
          style={sx(styles.randomBtn, props.actionsDisabled ? styles.btnDisabled : null)}
        >
          <MaterialIcons name="shuffle" size={rs(16)} color="#FFFFFF" style={styles.randomBtnIcon} />
          <Text style={styles.randomBtnText}>{Copy.randomChat.buttonLabel}</Text>
        </PressableScale>
      ) : null}

      <View style={styles.dividerRow}>
        <View style={styles.dividerLine} />
        <Text style={styles.dividerLabel}>{Copy.start.orJoinWithCode}</Text>
        <View style={styles.dividerLine} />
      </View>

      <TextInput
        value={props.chatId}
        onChangeText={(t) => props.onChatIdChange(t)}
        placeholder={Copy.start.chatIdPlaceholder}
        accessibilityLabel={A11Y.labels.chatIdInput}
        accessibilityHint={A11Y.hints.chatIdInput}
        placeholderTextColor={C.muted}
        autoCapitalize="none"
        autoCorrect={false}
        autoComplete="off"
        editable={!props.actionsDisabled}
        onFocus={() => setIsInputFocused(true)}
        onBlur={() => setIsInputFocused(false)}
        style={sx(
          styles.input,
          isInputFocused ? styles.inputFocused : null,
          isInputInvalid ? styles.inputBad : null,
          props.actionsDisabled ? styles.inputDisabled : null,
        )}
      />

      {props.showPasteAffordance && !props.actionsDisabled ? (
        <PressableScale
          accessibilityRole="button"
          accessibilityLabel={A11Y.labels.pasteChatId}
          accessibilityHint={A11Y.hints.pasteChatId}
          onPress={props.onPasteChatId}
          haptic="light"
          style={styles.pasteChip}
        >
          <Text style={styles.pasteChipText}>{Copy.actions.paste}</Text>
        </PressableScale>
      ) : null}

      {showValidationHint ? (
        <Text
          style={sx(
            styles.validationHint,
            props.isValid ? styles.validationHintGood : styles.validationHintBad,
          )}
        >
          {validationText}
        </Text>
      ) : (
        <View style={styles.validationSpacer} />
      )}

      <PressableScale
        accessibilityRole="button"
        accessibilityLabel={A11Y.labels.joinChat}
        accessibilityHint={A11Y.hints.joinChat}
        onPress={props.onJoin}
        disabled={props.joinDisabled}
        haptic="light"
        sound="tap"
        style={sx(styles.joinBtn, props.joinDisabled ? styles.joinBtnDisabled : null)}
      >
        <Text
          style={sx(
            styles.joinBtnText,
            props.joinDisabled ? styles.joinBtnTextDisabled : null,
          )}
        >
          {props.actionsDisabled ? Copy.status.initializing : Copy.actions.joinChat}
        </Text>
      </PressableScale>

      {props.statusText && !props.actionsDisabled ? (
        <Text style={styles.note}>{props.statusText}</Text>
      ) : null}

      {!props.randomChatAvailable && !props.actionsDisabled ? (
        <Text style={styles.randomHint}>{Copy.randomChat.notOptedInHint}</Text>
      ) : null}
    </>
  );
}

function createStyles(
  C: MatrixColors,
  tokens: SemanticTokens,
): ReturnType<typeof StyleSheet.create> {
  return StyleSheet.create({
    primaryBtn: {
      minHeight: rs(56),
      backgroundColor: C.fg,
      borderRadius: R.md,
      alignItems: "center",
      justifyContent: "center",
      shadowColor: C.fg,
      shadowOpacity: 0.25,
      shadowRadius: 16,
      shadowOffset: { width: 0, height: 6 },
      elevation: 4,
    },
    primaryBtnText: {
      ...T.button(C),
      color: "#FFFFFF",
      fontFamily: fonts.semibold,
      includeFontPadding: false,
    },
    dividerRow: {
      flexDirection: "row",
      alignItems: "center",
      marginVertical: SR.S4,
      gap: SR.S3,
    },
    dividerLine: {
      flex: 1,
      height: 1,
      backgroundColor: tokens.dividerSubtle,
    },
    dividerLabel: {
      ...T.meta(C),
      color: C.muted,
      letterSpacing: 0.4,
      fontSize: rf(11),
      fontFamily: fonts.medium,
    },
    input: {
      fontFamily: fonts.semibold,
      fontSize: rf(18),
      letterSpacing: 3,
      borderWidth: 1,
      borderColor: tokens.dividerSubtle,
      borderRadius: R.md,
      paddingHorizontal: SR.S4,
      paddingVertical: rs(14),
      marginBottom: SR.S1,
      backgroundColor: tokens.surfaceRaised,
      color: C.textPrimary,
      textAlign: "center",
      textTransform: "uppercase",
    },
    inputFocused: {
      borderColor: tokens.borderAccent,
      shadowColor: C.fg,
      shadowOpacity: 0.16,
      shadowRadius: 12,
      shadowOffset: { width: 0, height: 2 },
      elevation: 3,
    },
    inputBad: { borderColor: C.danger },
    inputDisabled: { opacity: 0.65 },
    pasteChip: {
      minHeight: 40,
      alignSelf: "center",
      alignItems: "center",
      justifyContent: "center",
      borderWidth: 1,
      borderColor: tokens.dividerSubtle,
      borderRadius: R.pill,
      backgroundColor: tokens.surface2,
      paddingHorizontal: SR.S3,
      marginBottom: SR.S1,
    },
    pasteChipText: {
      ...T.labelCaps(C),
      color: C.fg,
    },
    validationHint: {
      ...T.meta(C),
      marginBottom: SR.S3,
      textAlign: "center",
    },
    validationHintGood: { color: C.success },
    validationHintBad: { color: C.danger },
    validationSpacer: { height: rs(20) + SR.S3 },
    joinBtn: {
      minHeight: rs(52),
      backgroundColor: tokens.surfaceRaised,
      borderWidth: 1,
      borderColor: tokens.dividerSubtle,
      borderRadius: R.md,
      alignItems: "center",
      justifyContent: "center",
    },
    joinBtnDisabled: {
      opacity: 0.45,
    },
    joinBtnText: {
      ...T.button(C),
      color: C.fg,
      includeFontPadding: false,
    },
    joinBtnTextDisabled: { color: C.muted },
    btnDisabled: { opacity: 0.5 },
    note: {
      ...T.meta(C),
      marginTop: SR.S4,
      textAlign: "center",
    },
    randomBtn: {
      minHeight: rs(52),
      marginTop: SR.S3,
      backgroundColor: "transparent",
      borderWidth: 1,
      borderColor: C.fg,
      borderRadius: R.md,
      alignItems: "center",
      justifyContent: "center",
      flexDirection: "row",
      gap: rs(6),
    },
    randomBtnIcon: {
      opacity: 0.9,
    },
    randomBtnText: {
      ...T.button(C),
      color: C.fg,
      fontFamily: fonts.semibold,
      includeFontPadding: false,
    },
    randomHint: {
      ...T.meta(C),
      color: C.muted,
      marginTop: SR.S4,
      textAlign: "center",
      fontSize: rf(12),
      lineHeight: rf(12) * 1.6,
    },
  });
}
