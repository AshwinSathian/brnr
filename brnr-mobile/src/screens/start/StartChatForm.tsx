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
      <Text style={styles.label}>{Copy.actions.joinChat} (Chat ID)</Text>
      <TextInput
        value={props.chatId}
        onChangeText={(t) => props.onChatIdChange(t)}
        placeholder="12-char lowercase chat id"
        placeholderTextColor={C.muted}
        autoCapitalize="none"
        autoCorrect={false}
        editable={!props.actionsDisabled}
        style={sx(
          styles.input,
          props.touched && props.chatId.length > 0 && !props.isValid
            ? styles.inputBad
            : null,
          props.actionsDisabled ? styles.inputDisabled : null,
        )}
      />

      <PressableScale
        accessibilityRole="button"
        onPress={props.onJoin}
        disabled={props.joinDisabled}
        style={sx(styles.btn, props.joinDisabled ? styles.btnDisabled : null)}
      >
        <Text style={styles.btnText}>{
          props.actionsDisabled ? Copy.status.initializing : Copy.actions.joinChat
        }</Text>
      </PressableScale>

      <View style={{ height: S.S3 }} />

      <PressableScale
        accessibilityRole="button"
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
      textTransform: "uppercase",
    },
    input: {
      borderWidth: 1,
      borderColor: C.border,
      borderRadius: 12,
      paddingHorizontal: S.S3,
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
    },
    btnAlt: {
      backgroundColor: C.panel,
      borderWidth: 1,
      borderColor: C.border,
      paddingVertical: 12,
      borderRadius: 12,
      alignItems: "center",
    },
    btnDisabled: { opacity: 0.5 },
    btnText: {
      ...T.button(C),
      fontSize: 16,
      fontWeight: "800",
      fontFamily: fonts.bold,
      includeFontPadding: false,
    },
    btnAltText: {
      ...T.button(C),
      color: C.fg,
      fontSize: 16,
      fontWeight: "800",
      fontFamily: fonts.bold,
      includeFontPadding: false,
    },
    note: {
      ...T.meta(C),
      marginTop: S.S4,
      lineHeight: S.S4,
      alignItems: "center",
      textAlign: "center",
      textTransform: "uppercase",
    },
  });
}
