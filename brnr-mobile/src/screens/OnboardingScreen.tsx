import React from "react";
import { StyleSheet, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { PressableScale } from "../components/PressableScale";
import { fonts, type MatrixColors } from "../styles/theme";
import { useAppTheme } from "../theme/AppThemeContext";

type Props = Readonly<{
  infoMode?: boolean;
  onContinue: () => void;
  onSkip?: () => void;
  onBack?: () => void;
}>;

export function OnboardingScreen(props: Props): React.ReactElement {
  const { colors: C } = useAppTheme();
  const styles = React.useMemo(() => createStyles(C), [C]);

  return (
    <SafeAreaView style={styles.safe} edges={["top", "bottom"]}>
      <View style={styles.root}>
        {props.infoMode && props.onBack ? (
          <View style={styles.topRow}>
            <PressableScale
              accessibilityRole="button"
              onPress={props.onBack}
              style={styles.ghostBtn}
            >
              <Text style={styles.ghostBtnText}>Back</Text>
            </PressableScale>
          </View>
        ) : null}

        <Text style={styles.h1}>How BRNR Works</Text>

        <View style={styles.card}>
          <Text style={styles.pointTitle}>Ephemeral by default</Text>
          <Text style={styles.pointBody}>
            Messages are temporary. Treat chats as short-lived and sensitive.
          </Text>

          <Text style={styles.pointTitle}>Chat IDs are the key</Text>
          <Text style={styles.pointBody}>
            Anyone with a Chat ID can join that room. Share only with people you
            trust.
          </Text>

          <Text style={styles.pointTitle}>Panic wipe means global wipe</Text>
          <Text style={styles.pointBody}>
            Panic wipe clears the chat for everyone in that room and cannot be
            undone.
          </Text>

          <Text style={styles.pointTitle}>Rejoin behavior</Text>
          <Text style={styles.pointBody}>
            You can disconnect and rejoin using the same Chat ID, unless the
            chat has been wiped.
          </Text>
        </View>

        <PressableScale
          accessibilityRole="button"
          onPress={props.onContinue}
          style={styles.primaryBtn}
        >
          <Text style={styles.primaryBtnText}>
            {props.infoMode ? "Back to start" : "Continue"}
          </Text>
        </PressableScale>

        {!props.infoMode && props.onSkip ? (
          <PressableScale
            accessibilityRole="button"
            onPress={props.onSkip}
            style={styles.secondaryBtn}
          >
            <Text style={styles.secondaryBtnText}>Skip</Text>
          </PressableScale>
        ) : null}
      </View>
    </SafeAreaView>
  );
}

function createStyles(C: MatrixColors): ReturnType<typeof StyleSheet.create> {
  return StyleSheet.create({
    safe: {
      flex: 1,
      backgroundColor: C.bg,
    },
    root: {
      flex: 1,
      backgroundColor: C.bg,
      paddingHorizontal: 16,
      paddingBottom: 16,
      justifyContent: "center",
    },
    topRow: {
      position: "absolute",
      top: 12,
      left: 16,
    },
    h1: {
      fontSize: 28,
      color: C.fg,
      fontFamily: fonts.bold,
      textTransform: "uppercase",
      letterSpacing: 1.2,
      marginBottom: 12,
      textAlign: "center",
    },
    card: {
      borderWidth: 1,
      borderColor: C.border,
      borderRadius: 14,
      backgroundColor: C.panel,
      padding: 14,
      gap: 4,
    },
    pointTitle: {
      color: C.fg,
      fontFamily: fonts.semibold,
      fontSize: 13,
      textTransform: "uppercase",
      letterSpacing: 0.4,
      marginTop: 8,
    },
    pointBody: {
      color: C.fg,
      opacity: 0.92,
      fontFamily: fonts.regular,
      fontSize: 13,
      lineHeight: 18,
      marginBottom: 2,
    },
    primaryBtn: {
      marginTop: 16,
      borderRadius: 12,
      backgroundColor: C.fg,
      alignItems: "center",
      paddingVertical: 12,
    },
    primaryBtnText: {
      color: C.bg,
      fontFamily: fonts.bold,
      fontSize: 14,
      textTransform: "uppercase",
      letterSpacing: 0.5,
    },
    secondaryBtn: {
      marginTop: 10,
      borderRadius: 12,
      borderWidth: 1,
      borderColor: C.border,
      backgroundColor: C.panel2,
      alignItems: "center",
      paddingVertical: 10,
    },
    secondaryBtnText: {
      color: C.fg,
      fontFamily: fonts.semibold,
      fontSize: 13,
      textTransform: "uppercase",
    },
    ghostBtn: {
      borderWidth: 1,
      borderColor: C.border,
      borderRadius: 999,
      paddingHorizontal: 12,
      paddingVertical: 8,
      backgroundColor: C.panel,
    },
    ghostBtnText: {
      color: C.fg,
      textTransform: "uppercase",
      fontSize: 12,
      fontFamily: fonts.semibold,
      letterSpacing: 0.5,
    },
  });
}
