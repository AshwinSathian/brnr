import React from "react";
import { StyleSheet, Text, TextInput, View } from "react-native";
import { PressableScale } from "../../components/PressableScale";
import { A11Y } from "../../styles/accessibility";
import { sx } from "../../styles/compose";
import { Copy } from "../../styles/microcopy";
import { S } from "../../styles/spacing";
import { R, fonts, type MatrixColors } from "../../styles/theme";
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
  onPasteChatId: () => void;
  onChatIdChange: (value: string) => void;
  onJoin: () => void;
  onCreate: () => void;
}>;

export function StartChatForm(props: Props): React.ReactElement {
  const { colors: C } = useAppTheme();
  const styles = React.useMemo(() => createStyles(C), [C]);
  const [isInputFocused, setIsInputFocused] = React.useState(false);
  const showValidationHint = props.hasInput && !props.actionsDisabled;
  const isInputInvalid = props.touched && props.hasInput && !props.isValid;
  const validationText = props.isValid
    ? Copy.start.chatIdValidHint
    : Copy.start.chatIdInvalidHint;

  return (
    <>
      <Text style={styles.label}>{Copy.start.chatIdLabel}</Text>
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
      ) : null}

      <PressableScale
        accessibilityRole="button"
        accessibilityLabel={A11Y.labels.joinChat}
        accessibilityHint={A11Y.hints.joinChat}
        onPress={props.onJoin}
        disabled={props.joinDisabled}
        haptic="light"
        sound="tap"
        enableGlow
        glowStyle="soft"
        style={sx(
          styles.btn,
          props.joinDisabled ? styles.btnDisabled : null,
          props.joinDisabled ? styles.btnJoinDisabled : null,
        )}
      >
        <Text
          style={sx(styles.btnText, props.joinDisabled ? styles.btnTextDisabled : null)}
        >
          {props.actionsDisabled ? Copy.status.initializing : Copy.actions.joinChat}
        </Text>
      </PressableScale>

      <View style={{ height: S.S3 }} />

      <PressableScale
        accessibilityRole="button"
        accessibilityLabel={A11Y.labels.startNewChat}
        accessibilityHint={A11Y.hints.startNewChat}
        onPress={props.onCreate}
        disabled={props.createDisabled}
        style={sx(styles.btnAlt, props.createDisabled ? styles.btnDisabled : null)}
      >
        <Text style={styles.btnAltText}>{Copy.actions.startNewChat}</Text>
      </PressableScale>

      {props.statusText && !props.actionsDisabled ? (
        <Text style={styles.note}>{props.statusText}</Text>
      ) : null}
    </>
  );
}

function createStyles(C: MatrixColors): ReturnType<typeof StyleSheet.create> {
  return StyleSheet.create({
    label: {
      ...T.label(C),
      marginBottom: S.S2,
      alignItems: "center",
      textAlign: "center",
      textTransform: "none",
    },
    input: {
      borderWidth: 2,
      borderColor: C.olive,
      borderRadius: R.md,
      paddingHorizontal: S.S4,
      paddingVertical: S.S3,
      fontSize: 16,
      marginBottom: S.S2,
      backgroundColor: C.panel,
      color: C.fg,
      alignItems: "center",
      textAlign: "center",
      fontFamily: fonts.regular,
      textTransform: "none",
    },
    inputFocused: {
      borderColor: C.fg,
      shadowColor: C.fg,
      shadowOpacity: 0.16,
      shadowRadius: 10,
      shadowOffset: { width: 0, height: 2 },
      elevation: 2,
    },
    inputBad: { borderColor: C.danger, fontFamily: fonts.regular },
    inputDisabled: { opacity: 0.7, fontFamily: fonts.regular },
    pasteChip: {
      minHeight: 44,
      alignSelf: "center",
      alignItems: "center",
      justifyContent: "center",
      borderWidth: 1,
      borderColor: C.border,
      borderRadius: R.pill,
      backgroundColor: C.panel2,
      paddingHorizontal: S.S3,
      marginBottom: S.S2,
    },
    pasteChipText: {
      ...T.labelCaps(C),
      color: C.fg,
    },
    validationHint: {
      ...T.meta(C),
      marginBottom: S.S3,
      minHeight: S.S4,
      textAlign: "center",
      textTransform: "none",
    },
    validationHintGood: { color: C.olive },
    validationHintBad: { color: C.danger },
    btn: {
      minHeight: 52,
      backgroundColor: C.fg,
      borderWidth: 1,
      borderColor: C.fg,
      paddingVertical: 12,
      paddingHorizontal: S.S3,
      borderRadius: R.md,
      alignItems: "center",
      justifyContent: "center",
      shadowColor: C.fg,
      shadowOpacity: 0.16,
      shadowRadius: 12,
      shadowOffset: { width: 0, height: 4 },
      elevation: 2,
    },
    btnJoinDisabled: {
      backgroundColor: C.panel2,
      borderColor: C.border,
    },
    btnAlt: {
      minHeight: 52,
      backgroundColor: C.panel,
      borderWidth: 1,
      borderColor: C.border,
      paddingVertical: 12,
      paddingHorizontal: S.S3,
      borderRadius: R.md,
      alignItems: "center",
      justifyContent: "center",
    },
    btnDisabled: { opacity: 0.5 },
    btnText: {
      ...T.button(C),
      fontSize: 16,
      fontFamily: fonts.bold,
      includeFontPadding: false,
      textAlign: "center",
    },
    btnTextDisabled: { color: C.muted },
    btnAltText: {
      ...T.button(C),
      color: C.fg,
      fontSize: 16,
      fontFamily: fonts.bold,
      includeFontPadding: false,
      textAlign: "center",
    },
    note: {
      ...T.meta(C),
      marginTop: S.S4,
      lineHeight: S.S4,
      alignItems: "center",
      textAlign: "center",
      textTransform: "none",
    },
  });
}
