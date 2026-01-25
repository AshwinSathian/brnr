import * as Crypto from "expo-crypto";
import * as Haptics from "expo-haptics";
import React, { useMemo, useState } from "react";
import { StyleSheet, Text, TextInput, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { PressableScale } from "../components/PressableScale";
import { fonts, matrixTheme } from "../styles/theme";

type Props = Readonly<{
  initialChatId?: string;
  onConnect: (chatId: string) => void;
  actionsDisabled?: boolean;
  statusText?: string;
}>;

function looksLikeUuid(v: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
    v.trim(),
  );
}

function safeHapticImpact(): void {
  try {
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
  } catch {
    // ignore
  }
}

const C = matrixTheme.colors;

export function StartChatScreen(props: Props): React.ReactElement {
  const [chatId, setChatId] = useState(props.initialChatId ?? "");
  const [touched, setTouched] = useState(false);

  const isValid = useMemo(() => looksLikeUuid(chatId), [chatId]);
  const joinDisabled = Boolean(props.actionsDisabled) || !isValid;
  const createDisabled = Boolean(props.actionsDisabled);

  function handleCreate(): void {
    if (createDisabled) return;
    safeHapticImpact();
    const id = Crypto.randomUUID();
    props.onConnect(id);
  }

  function handleJoin(): void {
    if (joinDisabled) return;
    safeHapticImpact();
    props.onConnect(chatId.trim());
  }

  return (
    <SafeAreaView style={styles.safe} edges={["top", "bottom"]}>
      <View style={styles.root}>
        <Text style={styles.h1}>BRNR</Text>

        <Text style={styles.label}>Join chat (Chat ID)</Text>
        <TextInput
          value={chatId}
          onChangeText={(t) => {
            setChatId(t);
            setTouched(true);
          }}
          placeholder="xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx"
          placeholderTextColor={C.muted}
          autoCapitalize="none"
          autoCorrect={false}
          editable={true}
          style={[
            styles.input,
            touched && chatId.length > 0 && !isValid ? styles.inputBad : null,
            props.actionsDisabled ? styles.inputDisabled : null,
          ]}
        />

        <PressableScale
          accessibilityRole="button"
          onPress={handleJoin}
          disabled={joinDisabled}
          style={[styles.btn, joinDisabled ? styles.btnDisabled : null]}
        >
          <Text style={styles.btnText}>
            {props.actionsDisabled
              ? (props.statusText ?? "Initializing…")
              : "Join chat"}
          </Text>
        </PressableScale>

        <View style={{ height: 12 }} />

        <PressableScale
          accessibilityRole="button"
          onPress={handleCreate}
          disabled={createDisabled}
          style={[styles.btnAlt, createDisabled ? styles.btnDisabled : null]}
        >
          <Text style={styles.btnAltText}>Start new chat</Text>
        </PressableScale>

        {props.statusText && !props.actionsDisabled ? (
          <Text style={styles.note}>{props.statusText}</Text>
        ) : null}
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: C.bg },
  root: {
    flex: 1,
    padding: 16,
    justifyContent: "center",
    backgroundColor: C.bg,
  },
  h1: {
    fontSize: 36,
    fontWeight: "600",
    marginBottom: 6,
    color: C.fg,
    letterSpacing: 5,
    alignItems: "center",
    textAlign: "center",
    fontFamily: fonts.semibold,
  },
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
