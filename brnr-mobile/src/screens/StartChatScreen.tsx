import React, { useMemo, useState } from "react";
import { Pressable, StyleSheet, Text, TextInput, View } from "react-native";

type Props = Readonly<{
  initialChatId?: string;
  onConnect: (chatId: string) => void;
  disabled?: boolean;
}>;

function looksLikeUuid(v: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
    v.trim(),
  );
}

export function StartChatScreen(props: Props): React.ReactElement {
  const [chatId, setChatId] = useState(props.initialChatId ?? "");
  const [touched, setTouched] = useState(false);

  const isValid = useMemo(() => looksLikeUuid(chatId), [chatId]);
  const isDisabled = Boolean(props.disabled) || !isValid;

  return (
    <View style={styles.root}>
      <Text style={styles.h1}>BRNR</Text>
      <Text style={styles.h2}>Start Chat</Text>

      <Text style={styles.label}>Chat ID (UUID)</Text>
      <TextInput
        value={chatId}
        onChangeText={(t) => {
          setChatId(t);
          setTouched(true);
        }}
        placeholder="xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx"
        placeholderTextColor={THEME.muted}
        autoCapitalize="none"
        autoCorrect={false}
        editable={!props.disabled}
        style={[
          styles.input,
          touched && !isValid ? styles.inputBad : null,
          props.disabled ? styles.inputDisabled : null,
        ]}
      />

      <Pressable
        onPress={() => props.onConnect(chatId.trim())}
        disabled={isDisabled}
        style={[styles.btn, isDisabled ? styles.btnDisabled : null]}
      >
        <Text style={styles.btnText}>
          {props.disabled ? "Initializing..." : "Connect"}
        </Text>
      </Pressable>

      <Text style={styles.note}>
        Simulator can use localhost. Real devices can’t; use LAN IP in Expo
        extra config.
      </Text>
    </View>
  );
}

const THEME = {
  bg: "#000000",
  fg: "#B6FF00",
  muted: "#5B7A2B",
  border: "#173A14",
  error: "#FF3B30",
  panel: "#070B07",
} as const;

const styles = StyleSheet.create({
  root: {
    flex: 1,
    padding: 16,
    justifyContent: "center",
    backgroundColor: THEME.bg,
  },
  h1: {
    fontSize: 34,
    fontWeight: "800",
    marginBottom: 6,
    color: THEME.fg,
    letterSpacing: 2,
  },
  h2: { fontSize: 18, fontWeight: "700", marginBottom: 18, color: THEME.fg },
  label: { fontSize: 13, marginBottom: 8, color: THEME.fg },
  input: {
    borderWidth: 1,
    borderColor: THEME.border,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 16,
    marginBottom: 14,
    backgroundColor: THEME.panel,
    color: THEME.fg,
  },
  inputBad: { borderColor: THEME.error },
  inputDisabled: { opacity: 0.7 },
  btn: {
    backgroundColor: THEME.fg,
    paddingVertical: 12,
    borderRadius: 12,
    alignItems: "center",
  },
  btnDisabled: { opacity: 0.5 },
  btnText: { color: THEME.bg, fontSize: 16, fontWeight: "800" },
  note: { marginTop: 16, fontSize: 12, color: THEME.muted, lineHeight: 16 },
});
