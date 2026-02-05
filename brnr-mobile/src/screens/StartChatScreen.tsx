import * as Crypto from "expo-crypto";
import * as Haptics from "expo-haptics";
import React, { useMemo, useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { fonts, matrixTheme } from "../styles/theme";
import { StartChatForm } from "./start/StartChatForm";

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

      <StartChatForm
        chatId={chatId}
        touched={touched}
        isValid={isValid}
        actionsDisabled={Boolean(props.actionsDisabled)}
        joinDisabled={joinDisabled}
        createDisabled={createDisabled}
        statusText={props.statusText}
        onChatIdChange={(value) => {
          setChatId(value);
          setTouched(true);
        }}
        onJoin={handleJoin}
        onCreate={handleCreate}
      />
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
});
