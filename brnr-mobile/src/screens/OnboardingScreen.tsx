import React from "react";
import { StyleSheet, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { PressableScale } from "../components/PressableScale";
import { Copy } from "../styles/microcopy";
import { S } from "../styles/spacing";
import { type MatrixColors } from "../styles/theme";
import { T } from "../styles/typography";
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
              <Text style={styles.ghostBtnText}>{Copy.actions.back}</Text>
            </PressableScale>
          </View>
        ) : null}

        <Text style={styles.h1}>{Copy.onboarding.title}</Text>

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
            {props.infoMode ? Copy.actions.backToStart : Copy.actions.continue}
          </Text>
        </PressableScale>

        {!props.infoMode && props.onSkip ? (
          <PressableScale
            accessibilityRole="button"
            onPress={props.onSkip}
            style={styles.secondaryBtn}
          >
            <Text style={styles.secondaryBtnText}>{Copy.actions.skip}</Text>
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
      paddingHorizontal: S.S4,
      paddingBottom: S.S4,
      justifyContent: "center",
    },
    topRow: {
      position: "absolute",
      top: S.S3,
      left: S.S4,
    },
    h1: {
      ...T.h2(C),
      textTransform: "uppercase",
      letterSpacing: 1.2,
      marginBottom: S.S3,
      textAlign: "center",
    },
    card: {
      borderWidth: 1,
      borderColor: C.border,
      borderRadius: 14,
      backgroundColor: C.panel,
      padding: 14,
      gap: S.S1,
    },
    pointTitle: {
      ...T.bodyStrong(C),
      textTransform: "uppercase",
      letterSpacing: 0.4,
      marginTop: S.S2,
    },
    pointBody: {
      ...T.body(C),
      opacity: 0.92,
      marginBottom: 2,
    },
    primaryBtn: {
      marginTop: S.S4,
      borderRadius: 12,
      backgroundColor: C.fg,
      alignItems: "center",
      paddingVertical: 12,
    },
    primaryBtnText: {
      ...T.button(C),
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
      ...T.bodyStrong(C),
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
      ...T.labelCaps(C),
    },
  });
}
