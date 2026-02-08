import { MaterialIcons } from "@expo/vector-icons";
import React from "react";
import { StyleSheet, Text, View } from "react-native";
import { fonts, type MatrixColors } from "../../styles/theme";
import { useAppTheme } from "../../theme/AppThemeContext";

export function ChatEmptyState(): React.ReactElement {
  const { colors: C } = useAppTheme();
  const styles = React.useMemo(() => createStyles(C), [C]);

  return (
    <View style={styles.empty}>
      <Text style={styles.emptyTitle}>No messages yet</Text>

      <Text style={styles.emptySub}>
        BRNR chats are invite-only. Share your Chat ID to connect.
      </Text>

      <View style={styles.steps}>
        <Text style={styles.step}>
          <Text style={styles.stepNum}>1.</Text> Tap <Text style={styles.stepAccent}>
            <MaterialIcons name="content-copy" />
          </Text> (top-right).
        </Text>
        <Text style={styles.step}>
          <Text style={styles.stepNum}>2.</Text> Send the Chat ID to someone you trust.
        </Text>
        <Text style={styles.step}>
          <Text style={styles.stepNum}>3.</Text> They paste it on the Start screen and tap <Text style={styles.stepAccent}>Join</Text>.
        </Text>
      </View>
    </View>
  );
}

function createStyles(C: MatrixColors): ReturnType<typeof StyleSheet.create> {
  return StyleSheet.create({
  empty: {
    paddingTop: 44,
    paddingHorizontal: 16,
    alignItems: "center",
  },
  emptyTitle: {
    fontSize: 16,
    color: C.fg,
    fontWeight: "800",
    fontFamily: fonts.bold,
    textAlign: "center",
    textTransform: "uppercase",
  },
  emptySub: {
    marginTop: 10,
    fontSize: 12,
    color: C.muted,
    textAlign: "center",
    lineHeight: 16,
    fontFamily: fonts.regular,
    maxWidth: 320,
    textTransform: "uppercase",
  },
  steps: {
    marginTop: 14,
    width: "100%",
    maxWidth: 360,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  step: {
    fontSize: 10,
    color: C.fg,
    lineHeight: 18,
    fontFamily: fonts.regular,
    marginBottom: 6,
    textTransform: "uppercase",
  },
  stepNum: {
    fontWeight: "800",
    fontFamily: fonts.bold,
    color: C.fg,
    textTransform: "uppercase",
  },
  stepAccent: {
    fontWeight: "800",
    fontFamily: fonts.bold,
    color: C.fg,
    textTransform: "uppercase",
  },
  });
}
