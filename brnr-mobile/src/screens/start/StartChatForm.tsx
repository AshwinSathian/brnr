import React from "react";
import { StyleSheet, Text, TextInput, View } from "react-native";
import { PressableScale } from "../../components/PressableScale";
import { sx } from "../../styles/compose";
import { Copy } from "../../styles/microcopy";
import { S } from "../../styles/spacing";
import { fonts, type MatrixColors } from "../../styles/theme";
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
        placeholderTextColor={C.muted}
        autoCapitalize="none"
        autoCorrect={false}
        editable={!props.actionsDisabled}
        style={sx(
          styles.input,
          isInputInvalid ? styles.inputBad : null,
          props.actionsDisabled ? styles.inputDisabled : null,
        )}
      />
      {props.showPasteAffordance && !props.actionsDisabled ? (
        <PressableScale
          accessibilityRole="button"
          accessibilityLabel="Paste chat ID"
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
        accessibilityLabel="Join chat"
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
        accessibilityLabel="Start new chat"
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
      borderRadius: 12,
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
    inputBad: { borderColor: C.danger, fontFamily: fonts.regular },
    inputDisabled: { opacity: 0.7, fontFamily: fonts.regular },
    pasteChip: {
      minHeight: 44,
      alignSelf: "center",
      alignItems: "center",
      justifyContent: "center",
      borderWidth: 1,
      borderColor: C.border,
      borderRadius: 999,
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
      minHeight: 48,
      backgroundColor: C.fg,
      borderWidth: 1,
      borderColor: C.fg,
      paddingVertical: 12,
      paddingHorizontal: S.S3,
      borderRadius: 12,
      alignItems: "center",
      justifyContent: "center",
    },
    btnJoinDisabled: {
      backgroundColor: C.panel2,
      borderColor: C.border,
    },
    btnAlt: {
      minHeight: 48,
      backgroundColor: C.panel,
      borderWidth: 1,
      borderColor: C.border,
      paddingVertical: 12,
      paddingHorizontal: S.S3,
      borderRadius: 12,
      alignItems: "center",
      justifyContent: "center",
    },
    btnDisabled: { opacity: 0.5 },
    btnText: {
      ...T.button(C),
      fontSize: 16,
      fontWeight: "800",
      fontFamily: fonts.bold,
      includeFontPadding: false,
      textAlign: "center",
    },
    btnTextDisabled: { color: C.muted },
    btnAltText: {
      ...T.button(C),
      color: C.fg,
      fontSize: 16,
      fontWeight: "800",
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
