import React from "react";
import { StyleSheet, Text, TextInput, View } from "react-native";
import { PressableScale } from "../../components/PressableScale";
import { fonts, type MatrixColors } from "../../styles/theme";
import { useAppTheme } from "../../theme/AppThemeContext";

type Props = Readonly<{
  chatId: string;
  touched: boolean;
  isValid: boolean;
  actionsDisabled: boolean;
  joinDisabled: boolean;
  createDisabled: boolean;
  statusText?: string;
  onChatIdChange: (value: string) => void;
  onJoin: () => void;
  onCreate: () => void;
}>;

export function StartChatForm(props: Props): React.ReactElement {
  const { colors: C } = useAppTheme();
  const styles = React.useMemo(() => createStyles(C), [C]);

  return (
    <>
      <Text style={styles.label}>Join chat (Chat ID)</Text>
      <TextInput
        value={props.chatId}
        onChangeText={(t) => props.onChatIdChange(t)}
        placeholder="12-char lowercase chat id"
        placeholderTextColor={C.muted}
        autoCapitalize="none"
        autoCorrect={false}
        editable={!props.actionsDisabled}
        style={[
          styles.input,
          props.touched && props.chatId.length > 0 && !props.isValid
            ? styles.inputBad
            : null,
          props.actionsDisabled ? styles.inputDisabled : null,
        ]}
      />

      <PressableScale
        accessibilityRole="button"
        onPress={props.onJoin}
        disabled={props.joinDisabled}
        style={[styles.btn, props.joinDisabled ? styles.btnDisabled : null]}
      >
        <Text style={styles.btnText}>{
          props.actionsDisabled ? "Initializing…" : "Join chat"
        }</Text>
      </PressableScale>

      <View style={{ height: 12 }} />

      <PressableScale
        accessibilityRole="button"
        onPress={props.onCreate}
        disabled={props.createDisabled}
        style={[styles.btnAlt, props.createDisabled ? styles.btnDisabled : null]}
      >
        <Text style={styles.btnAltText}>Start new chat</Text>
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
      fontSize: 13,
      marginBottom: 8,
      color: C.fg,
      alignItems: "center",
      textAlign: "center",
      fontFamily: fonts.regular,
      textTransform: "uppercase",
    },
    input: {
      borderWidth: 1,
      borderColor: C.border,
      borderRadius: 12,
      paddingHorizontal: 12,
      paddingVertical: 10,
      fontSize: 16,
      marginBottom: 14,
      backgroundColor: C.panel,
      color: C.fg,
      alignItems: "center",
      textAlign: "center",
      fontFamily: fonts.regular,
      textTransform: "uppercase",
    },
    inputBad: { borderColor: C.danger, fontFamily: fonts.regular },
    inputDisabled: { opacity: 0.7, fontFamily: fonts.regular },
    btn: {
      backgroundColor: C.fg,
      paddingVertical: 12,
      borderRadius: 12,
      alignItems: "center",
      fontFamily: fonts.regular,
    },
    btnAlt: {
      backgroundColor: C.panel,
      borderWidth: 1,
      borderColor: C.border,
      paddingVertical: 12,
      borderRadius: 12,
      alignItems: "center",
      fontFamily: fonts.regular,
    },
    btnDisabled: { opacity: 0.5, fontFamily: fonts.regular },
    btnText: {
      color: C.bg,
      fontSize: 16,
      fontWeight: "800",
      fontFamily: fonts.bold,
      includeFontPadding: false,
      textTransform: "uppercase",
    },
    btnAltText: {
      color: C.fg,
      fontSize: 16,
      fontWeight: "800",
      fontFamily: fonts.bold,
      includeFontPadding: false,
      textTransform: "uppercase",
    },
    note: {
      marginTop: 16,
      fontSize: 12,
      color: C.muted,
      lineHeight: 16,
      alignItems: "center",
      textAlign: "center",
      fontFamily: fonts.regular,
      textTransform: "uppercase",
    },
  });
}
