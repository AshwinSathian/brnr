import React from "react";
import {
    ScrollView,
    StyleSheet,
    Text,
    View
} from "react-native";
import Reanimated, {
    Easing,
    useAnimatedStyle,
    useSharedValue,
    withDelay,
    withTiming,
    type SharedValue,
} from "react-native-reanimated";
import { SafeAreaView } from "react-native-safe-area-context";
import { AmbientBackground } from "../components/ambient/AmbientBackground";
import { GlassCard } from "../components/GlassCard";
import { GradientButton } from "../components/GradientButton";
import { OnboardingRow } from "../components/onboarding/OnboardingRow";
import { PressableScale } from "../components/PressableScale";
import { useReduceMotion } from "../hooks/useReduceMotion";
import { A11Y } from "../styles/accessibility";
import { Copy } from "../styles/microcopy";
import { getDuration, MotionDurations } from "../styles/motion";
import { rs } from "../styles/scale";
import { SR } from "../styles/spacing";
import { R, type MatrixColors } from "../styles/theme";
import type { SemanticTokens } from "../styles/tokens";
import { T, TMaxFontMultiplier } from "../styles/typography";
import { useAppTheme } from "../theme/AppThemeContext";

type Props = Readonly<{
  infoMode?: boolean;
  onContinue: () => void;
  onSkip?: () => void;
  onBack?: () => void;
}>;

const ROWS = [
  { icon: "timer-off" as const, titleKey: "ephemeralTitle", bodyKey: "ephemeralBody" },
  { icon: "lock"       as const, titleKey: "safetyTitle",   bodyKey: "safetyBody"   },
  { icon: "warning"    as const, titleKey: "panicTitle",     bodyKey: "panicBody"    },
  { icon: "devices"    as const, titleKey: "rejoinTitle",    bodyKey: "rejoinBody"   },
] as const;

const STAGGER_MS = 64;
// Spring-like ease replicating Material You's decelerate curve.
const EASE_OUT = Easing.bezier(0.22, 1.0, 0.36, 1.0);

type FadeSlideProps = Readonly<{
  progress: SharedValue<number>;
  dy?: number;
  dScale?: number;
  children: React.ReactNode;
}>;

function FadeSlide({ progress, dy = rs(10), dScale = 0, children }: FadeSlideProps): React.ReactElement {
  const style = useAnimatedStyle(() => {
    const t = progress.value;
    if (dScale > 0) {
      return {
        opacity: t,
        transform: [{ translateY: (1 - t) * dy }, { scale: 1 - dScale * (1 - t) }],
      };
    }
    return {
      opacity: t,
      transform: [{ translateY: (1 - t) * dy }],
    };
  });
  return <Reanimated.View style={style}>{children}</Reanimated.View>;
}

export function OnboardingScreen(props: Props): React.ReactElement {
  const { colors: C, tokens } = useAppTheme();
  const { reduceMotion } = useReduceMotion();
  const styles = React.useMemo(() => createStyles(C, tokens), [C, tokens]);

  const headerProgress = useSharedValue(0);
  // Four shared values, one per row — hooks cannot be called in loops.
  const rowP0 = useSharedValue(0);
  const rowP1 = useSharedValue(0);
  const rowP2 = useSharedValue(0);
  const rowP3 = useSharedValue(0);
  const rowProgress = [rowP0, rowP1, rowP2, rowP3] as const;
  const ctaProgress = useSharedValue(0);

  const hasRun = React.useRef(false);

  React.useEffect(() => {
    if (hasRun.current) return;
    hasRun.current = true;

    const dur = getDuration(MotionDurations.slow, reduceMotion);
    const ctaDur = getDuration(MotionDurations.standard, reduceMotion);

    if (reduceMotion) {
      headerProgress.value = 1;
      rowProgress.forEach((p) => { p.value = 1; });
      ctaProgress.value = 1;
      return;
    }

    headerProgress.value = withTiming(1, { duration: dur, easing: EASE_OUT });

    rowProgress.forEach((p, i) => {
      p.value = withDelay(
        dur + i * STAGGER_MS,
        withTiming(1, { duration: dur, easing: EASE_OUT }),
      );
    });

    ctaProgress.value = withDelay(
      dur + ROWS.length * STAGGER_MS,
      withTiming(1, { duration: ctaDur, easing: EASE_OUT }),
    );
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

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
                accessibilityLabel={A11Y.labels.back}
                accessibilityHint={A11Y.hints.back}
                onPress={props.onBack}
                style={styles.ghostBtn}
              >
                <Text style={styles.ghostBtnText}>{Copy.actions.back}</Text>
              </PressableScale>
            </View>
          ) : (
            <View style={styles.topSpacer} />
          )}

          <FadeSlide progress={headerProgress}>
            <View style={styles.headerBlock}>
              <Text
                style={styles.h1}
                maxFontSizeMultiplier={TMaxFontMultiplier.displaySm}
              >
                {Copy.onboarding.title}
              </Text>
              <Text style={styles.subtitle}>{Copy.onboarding.subtitle}</Text>
            </View>
          </FadeSlide>

          <View style={styles.cardsStack}>
            {ROWS.map((row, i) => (
              <FadeSlide key={row.icon} progress={rowProgress[i]} dy={rs(14)} dScale={0.025}>
                <GlassCard style={styles.featureCard}>
                  <OnboardingRow
                    iconName={row.icon}
                    title={Copy.onboarding.rows[row.titleKey]}
                    body={Copy.onboarding.rows[row.bodyKey]}
                  />
                </GlassCard>
              </FadeSlide>
            ))}
          </View>

          <FadeSlide progress={ctaProgress}>
            <View style={styles.ctaBlock}>
              <GradientButton
                label={props.infoMode ? Copy.actions.backToStart : Copy.actions.continue}
                onPress={props.onContinue}
                accessibilityLabel={props.infoMode ? Copy.actions.backToStart : Copy.actions.continue}
              />

              {!props.infoMode && props.onSkip ? (
                <PressableScale
                  accessibilityRole="button"
                  accessibilityLabel={Copy.actions.skip}
                  onPress={props.onSkip}
                  style={styles.skipBtn}
                >
                  <Text style={styles.skipBtnText}>{Copy.actions.skip}</Text>
                </PressableScale>
              ) : null}
            </View>
          </FadeSlide>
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
    safe: { flex: 1, backgroundColor: C.bg },
    root: { flex: 1, backgroundColor: C.bg },
    scrollContent: {
      flexGrow: 1,
      paddingHorizontal: SR.S4,
      paddingBottom: SR.S5,
      justifyContent: "center",
    },
    topRow: {
      marginTop: SR.S1,
      marginBottom: SR.S4,
    },
    topSpacer: {
      height: rs(48),
    },
    ghostBtn: {
      alignSelf: "flex-start",
      borderWidth: 1,
      borderColor: tokens.dividerSubtle,
      borderRadius: R.pill,
      paddingHorizontal: SR.S3,
      paddingVertical: rs(8),
      backgroundColor: tokens.surfaceRaised,
      minHeight: 44,
      justifyContent: "center",
    },
    ghostBtnText: {
      ...T.bodyStrong(C),
    },
    headerBlock: {
      marginBottom: SR.S4,
      alignItems: "center",
    },
    h1: {
      ...T.displaySm(C),
      textAlign: "center",
      marginBottom: rs(8),
    },
    subtitle: {
      ...T.body(C),
      color: C.text3,
      textAlign: "center",
      maxWidth: 280,
    },
    cardsStack: {
      gap: SR.S2,
      marginBottom: SR.S4,
    },
    featureCard: {
      padding: SR.S3,
      borderWidth: 1,
      borderColor: tokens.dividerSubtle,
    },
    ctaBlock: {
      gap: SR.S2,
    },
    skipBtn: {
      minHeight: 44,
      borderRadius: R.md,
      borderWidth: 1,
      borderColor: tokens.dividerSubtle,
      backgroundColor: tokens.surface2,
      alignItems: "center",
      justifyContent: "center",
      paddingVertical: rs(10),
    },
    skipBtnText: {
      ...T.bodyStrong(C),
      color: C.muted,
    },
  });
}
