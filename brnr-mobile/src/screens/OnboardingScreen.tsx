import React from "react";
import {
    Animated,
    ScrollView,
    StyleSheet,
    Text,
    View
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { AmbientBackground } from "../components/ambient/AmbientBackground";
import { OnboardingRow } from "../components/onboarding/OnboardingRow";
import { PressableScale } from "../components/PressableScale";
import { useReduceMotion } from "../hooks/useReduceMotion";
import { Copy } from "../styles/microcopy";
import { getDuration, MotionCurves, MotionDurations } from "../styles/motion";
import { rs } from "../styles/scale";
import { SR } from "../styles/spacing";
import { type MatrixColors, type SemanticTokens } from "../styles/theme";
import { T } from "../styles/typography";
import { useAppTheme } from "../theme/AppThemeContext";

type Props = Readonly<{
  infoMode?: boolean;
  onContinue: () => void;
  onSkip?: () => void;
  onBack?: () => void;
}>;

const ROW_STAGGER_MS = 56;
const ROW_START_Y = 12;
const ROW_START_SCALE = 0.985;
const CTA_HAPTIC = "light" as const;
const CTA_GLOW = "soft" as const;

export function OnboardingScreen(props: Props): React.ReactElement {
  const { colors: C, tokens } = useAppTheme();
  const { reduceMotion } = useReduceMotion();
  const styles = React.useMemo(() => createStyles(C, tokens), [C, tokens]);
  const opacity = React.useRef(new Animated.Value(0)).current;
  const translateY = React.useRef(new Animated.Value(8)).current;
  const hasRunEntrance = React.useRef(false);
  const rowOpacities = React.useRef(
    Array.from({ length: 4 }, () => new Animated.Value(0)),
  ).current;
  const rowTranslateY = React.useRef(
    Array.from({ length: 4 }, () => new Animated.Value(ROW_START_Y)),
  ).current;
  const rowScale = React.useRef(
    Array.from({ length: 4 }, () => new Animated.Value(ROW_START_SCALE)),
  ).current;

  React.useEffect(() => {
    const contentDuration = getDuration(MotionDurations.standard, reduceMotion);
    const rowDuration = getDuration(MotionDurations.slow, reduceMotion);

    if (reduceMotion) {
      opacity.stopAnimation();
      translateY.stopAnimation();
      opacity.setValue(1);
      translateY.setValue(0);
      rowOpacities.forEach((value) => {
        value.stopAnimation();
        value.setValue(1);
      });
      rowTranslateY.forEach((value) => {
        value.stopAnimation();
        value.setValue(0);
      });
      rowScale.forEach((value) => {
        value.stopAnimation();
        value.setValue(1);
      });
      return;
    }

    if (hasRunEntrance.current) {
      return;
    }
    hasRunEntrance.current = true;

    opacity.setValue(0);
    translateY.setValue(8);
    rowOpacities.forEach((value) => value.setValue(0));
    rowTranslateY.forEach((value) => value.setValue(ROW_START_Y));
    rowScale.forEach((value) => value.setValue(ROW_START_SCALE));

    const rowAnimations = rowOpacities.map((rowOpacity, index) =>
      Animated.parallel([
        Animated.timing(rowOpacity, {
          toValue: 1,
          duration: rowDuration,
          easing: MotionCurves.out,
          useNativeDriver: true,
        }),
        Animated.timing(rowTranslateY[index], {
          toValue: 0,
          duration: rowDuration,
          easing: MotionCurves.out,
          useNativeDriver: true,
        }),
        Animated.timing(rowScale[index], {
          toValue: 1,
          duration: rowDuration,
          easing: MotionCurves.out,
          useNativeDriver: true,
        }),
      ]),
    );

    Animated.parallel([
      Animated.timing(opacity, {
        toValue: 1,
        duration: contentDuration,
        easing: MotionCurves.out,
        useNativeDriver: true,
      }),
      Animated.timing(translateY, {
        toValue: 0,
        duration: contentDuration,
        easing: MotionCurves.out,
        useNativeDriver: true,
      }),
      Animated.stagger(ROW_STAGGER_MS, rowAnimations),
    ]).start();
  }, [
    opacity,
    reduceMotion,
    rowOpacities,
    rowScale,
    rowTranslateY,
    translateY,
  ]);

  const rowAnimations = React.useMemo(
    () =>
      rowOpacities.map((rowOpacity, index) => ({
        opacity: rowOpacity,
        transform: [{ translateY: rowTranslateY[index] }, { scale: rowScale[index] }],
      })),
    [rowOpacities, rowScale, rowTranslateY],
  );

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
              <Animated.View style={rowAnimations[0]}>
                <OnboardingRow
                  iconName="timer-off"
                  title={Copy.onboarding.rows.ephemeralTitle}
                  body={Copy.onboarding.rows.ephemeralBody}
                />
              </Animated.View>
              <Animated.View style={rowAnimations[1]}>
                <OnboardingRow
                  iconName="vpn-key"
                  title={Copy.onboarding.rows.safetyTitle}
                  body={Copy.onboarding.rows.safetyBody}
                />
              </Animated.View>
              <Animated.View style={rowAnimations[2]}>
                <OnboardingRow
                  iconName="warning"
                  title={Copy.onboarding.rows.panicTitle}
                  body={Copy.onboarding.rows.panicBody}
                />
              </Animated.View>
              <Animated.View style={rowAnimations[3]}>
                <OnboardingRow
                  iconName="devices"
                  title={Copy.onboarding.rows.rejoinTitle}
                  body={Copy.onboarding.rows.rejoinBody}
                />
              </Animated.View>
            </View>

            <PressableScale
              accessibilityRole="button"
              onPress={props.onContinue}
              haptic={CTA_HAPTIC}
              enableGlow
              glowStyle={CTA_GLOW}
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

function createStyles(
  C: MatrixColors,
  tokens: SemanticTokens,
): ReturnType<typeof StyleSheet.create> {
  return StyleSheet.create({
    safe: {
      flex: 1,
      backgroundColor: C.bg,
    },
    root: {
      flex: 1,
      backgroundColor: C.bg,
      paddingHorizontal: SR.S4,
      paddingBottom: SR.S4,
    },
    scrollContent: {
      flexGrow: 1,
      justifyContent: "center",
      paddingTop: SR.S2,
    },
    content: {
      width: "100%",
    },
    topRow: {
      marginBottom: SR.S4,
    },
    topSpacer: {
      height: rs(34) + SR.S4,
    },
    h1: {
      ...T.h2(C),
      textTransform: "none",
      letterSpacing: 0.9,
      marginBottom: SR.S4,
      textAlign: "center",
    },
    card: {
      borderWidth: 1,
      borderColor: tokens.dividerSubtle,
      borderRadius: rs(14),
      backgroundColor: C.panel,
      padding: SR.S3,
      gap: SR.S3,
    },
    primaryBtn: {
      marginTop: SR.S4,
      borderRadius: rs(12),
      backgroundColor: C.fg,
      alignItems: "center",
      justifyContent: "center",
      paddingVertical: SR.S3,
      minHeight: Math.max(44, rs(48)),
    },
    primaryBtnText: {
      ...T.button(C),
    },
    secondaryBtn: {
      marginTop: SR.S3,
      borderRadius: rs(12),
      borderWidth: 1,
      borderColor: tokens.dividerSubtle,
      backgroundColor: C.panel2,
      alignItems: "center",
      justifyContent: "center",
      paddingVertical: rs(10),
      minHeight: 44,
    },
    secondaryBtnText: {
      ...T.bodyStrong(C),
      textTransform: "none",
    },
    ghostBtn: {
      borderWidth: 1,
      borderColor: tokens.dividerSubtle,
      borderRadius: rs(999),
      paddingHorizontal: SR.S3,
      paddingVertical: SR.S2,
      backgroundColor: C.panel,
      minHeight: 44,
      justifyContent: "center",
    },
    ghostBtnText: {
      ...T.labelCaps(C),
    },
  });
}
