import type { ChatId } from "@brnr/contracts";
import { isValidChatId } from "@brnr/contracts";
import * as Haptics from "expo-haptics";
import React, { useMemo, useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { fonts, matrixTheme } from "../styles/theme";
import { generateChatId } from "../utils/chatId";
import { StartChatForm } from "./start/StartChatForm";

type Props = Readonly<{
  initialChatId?: string;
  onConnect: (chatId: ChatId) => void;
  actionsDisabled?: boolean;
  statusText?: string;
}>;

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

  const normalizedChatId = useMemo(() => chatId.trim().toLowerCase(), [chatId]);
  const isValid = useMemo(
    () => isValidChatId(normalizedChatId),
    [normalizedChatId],
  );
  const hasInvalidInput = touched && normalizedChatId.length > 0 && !isValid;
  const joinDisabled = Boolean(props.actionsDisabled) || !isValid;
  const createDisabled = Boolean(props.actionsDisabled);
  const statusText = hasInvalidInput ? "Invalid Chat ID" : props.statusText;

  function handleCreate(): void {
    if (createDisabled) return;
    safeHapticImpact();
    const id = generateChatId();
    props.onConnect(id);
  }

  function handleJoin(): void {
    if (joinDisabled) return;
    safeHapticImpact();
    props.onConnect(normalizedChatId);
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
          statusText={statusText}
          onChatIdChange={(value) => {
            setChatId(value.toLowerCase());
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
