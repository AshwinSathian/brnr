import React from "react";
import {
  Animated,
  Easing,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { AmbientBackground } from "../components/ambient/AmbientBackground";
import { OnboardingRow } from "../components/onboarding/OnboardingRow";
import { PressableScale } from "../components/PressableScale";
import { useReduceMotion } from "../hooks/useReduceMotion";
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
  const { reduceMotion } = useReduceMotion();
  const styles = React.useMemo(() => createStyles(C), [C]);
  const opacity = React.useRef(new Animated.Value(0)).current;
  const translateY = React.useRef(new Animated.Value(8)).current;

  React.useEffect(() => {
    if (reduceMotion) {
      opacity.stopAnimation();
      translateY.stopAnimation();
      opacity.setValue(1);
      translateY.setValue(0);
      return;
    }

    opacity.setValue(0);
    translateY.setValue(8);
    Animated.parallel([
      Animated.timing(opacity, {
        toValue: 1,
        duration: 190,
        easing: Easing.out(Easing.quad),
        useNativeDriver: true,
      }),
      Animated.timing(translateY, {
        toValue: 0,
        duration: 190,
        easing: Easing.out(Easing.quad),
        useNativeDriver: true,
      }),
    ]).start();
  }, [opacity, reduceMotion, translateY]);

  return (
    <SafeAreaView style={styles.safe} edges={["top", "bottom"]}>
      <View style={styles.root}>
        <AmbientBackground />
        <ScrollView
          contentContainerStyle={styles.scrollContent}
          showsVerticalScrollIndicator={false}
        >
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
          ) : (
            <View style={styles.topSpacer} />
          )}
          <Animated.View
            style={[styles.content, { opacity, transform: [{ translateY }] }]}
          >
            <Text style={styles.h1}>{Copy.onboarding.title}</Text>

            <View style={styles.card}>
              <OnboardingRow
                iconName="timer-off"
                title={Copy.onboarding.rows.ephemeralTitle}
                body={Copy.onboarding.rows.ephemeralBody}
              />
              <OnboardingRow
                iconName="vpn-key"
                title={Copy.onboarding.rows.safetyTitle}
                body={Copy.onboarding.rows.safetyBody}
              />
              <OnboardingRow
                iconName="warning"
                title={Copy.onboarding.rows.panicTitle}
                body={Copy.onboarding.rows.panicBody}
              />
              <OnboardingRow
                iconName="devices"
                title={Copy.onboarding.rows.rejoinTitle}
                body={Copy.onboarding.rows.rejoinBody}
              />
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
          </Animated.View>
        </ScrollView>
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
    },
    scrollContent: {
      flexGrow: 1,
      justifyContent: "center",
      paddingTop: S.S2,
    },
    content: {
      width: "100%",
    },
    topRow: {
      marginBottom: S.S4,
    },
    topSpacer: {
      height: 34 + S.S4,
    },
    h1: {
      ...T.h2(C),
      textTransform: "none",
      letterSpacing: 0.4,
      marginBottom: S.S3,
      textAlign: "center",
    },
    card: {
      borderWidth: 1,
      borderColor: C.border,
      borderRadius: 14,
      backgroundColor: C.panel,
      padding: S.S3,
      gap: S.S2,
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
      textTransform: "none",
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
