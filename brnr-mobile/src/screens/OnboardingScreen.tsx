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
import { A11Y } from "../styles/accessibility";
import { Copy } from "../styles/microcopy";
import { getDuration, MotionCurves, MotionDurations } from "../styles/motion";
import { rf, rs } from "../styles/scale";
import { SR } from "../styles/spacing";
import { fonts, R, type MatrixColors } from "../styles/theme";
import type { SemanticTokens } from "../styles/tokens";
import { T } from "../styles/typography";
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

export function OnboardingScreen(props: Props): React.ReactElement {
  const { colors: C, tokens } = useAppTheme();
  const { reduceMotion } = useReduceMotion();
  const styles = React.useMemo(() => createStyles(C, tokens), [C, tokens]);

  // Header + CTA block
  const headerOpacity = React.useRef(new Animated.Value(0)).current;
  const headerY = React.useRef(new Animated.Value(rs(10))).current;
  // One animated value per row
  const rowOpacities = React.useRef(
    Array.from({ length: ROWS.length }, () => new Animated.Value(0)),
  ).current;
  const rowTranslateY = React.useRef(
    Array.from({ length: ROWS.length }, () => new Animated.Value(rs(14))),
  ).current;
  const rowScales = React.useRef(
    Array.from({ length: ROWS.length }, () => new Animated.Value(0.975)),
  ).current;
  // CTA
  const ctaOpacity = React.useRef(new Animated.Value(0)).current;
  const ctaY = React.useRef(new Animated.Value(rs(10))).current;

  const hasRun = React.useRef(false);

  React.useEffect(() => {
    if (hasRun.current) return;
    hasRun.current = true;

    const dur = getDuration(MotionDurations.slow, reduceMotion);
    const ease = MotionCurves.out;

    if (reduceMotion) {
      headerOpacity.setValue(1);
      headerY.setValue(0);
      rowOpacities.forEach((v) => v.setValue(1));
      rowTranslateY.forEach((v) => v.setValue(0));
      rowScales.forEach((v) => v.setValue(1));
      ctaOpacity.setValue(1);
      ctaY.setValue(0);
      return;
    }

    const rowAnims = rowOpacities.map((op, i) =>
      Animated.parallel([
        Animated.timing(op, { toValue: 1, duration: dur, easing: ease, useNativeDriver: true }),
        Animated.timing(rowTranslateY[i], { toValue: 0, duration: dur, easing: ease, useNativeDriver: true }),
        Animated.timing(rowScales[i], { toValue: 1, duration: dur, easing: ease, useNativeDriver: true }),
      ]),
    );

    Animated.sequence([
      Animated.parallel([
        Animated.timing(headerOpacity, { toValue: 1, duration: dur, easing: ease, useNativeDriver: true }),
        Animated.timing(headerY, { toValue: 0, duration: dur, easing: ease, useNativeDriver: true }),
      ]),
      Animated.stagger(STAGGER_MS, [
        ...rowAnims,
        Animated.parallel([
          Animated.timing(ctaOpacity, { toValue: 1, duration: getDuration(MotionDurations.standard, reduceMotion), easing: ease, useNativeDriver: true }),
          Animated.timing(ctaY, { toValue: 0, duration: getDuration(MotionDurations.standard, reduceMotion), easing: ease, useNativeDriver: true }),
        ]),
      ]),
    ]).start();
  }, [
    ctaOpacity, ctaY,
    headerOpacity, headerY,
    reduceMotion,
    rowOpacities, rowScales, rowTranslateY,
  ]);

  return (
    <SafeAreaView style={styles.safe} edges={["top", "bottom"]}>
      <View style={styles.root}>
        <AmbientBackground />
        <ScrollView
          contentContainerStyle={styles.scrollContent}
          showsVerticalScrollIndicator={false}
        >
          {/* Back / spacer */}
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

          {/* Heading */}
          <Animated.View
            style={[styles.headerBlock, { opacity: headerOpacity, transform: [{ translateY: headerY }] }]}
          >
            <Text style={styles.h1}>{Copy.onboarding.title}</Text>
            <Text style={styles.subtitle}>{Copy.onboarding.subtitle}</Text>
          </Animated.View>

          {/* Feature cards — each row is its own card */}
          <View style={styles.cardsStack}>
            {ROWS.map((row, i) => (
              <Animated.View
                key={row.icon}
                style={[
                  styles.featureCard,
                  {
                    opacity: rowOpacities[i],
                    transform: [
                      { translateY: rowTranslateY[i] },
                      { scale: rowScales[i] },
                    ],
                  },
                ]}
              >
                <OnboardingRow
                  iconName={row.icon}
                  title={Copy.onboarding.rows[row.titleKey]}
                  body={Copy.onboarding.rows[row.bodyKey]}
                />
              </Animated.View>
            ))}
          </View>

          {/* CTA */}
          <Animated.View
            style={[styles.ctaBlock, { opacity: ctaOpacity, transform: [{ translateY: ctaY }] }]}
          >
            <PressableScale
              accessibilityRole="button"
              accessibilityLabel={props.infoMode ? Copy.actions.backToStart : Copy.actions.continue}
              onPress={props.onContinue}
              haptic="light"
              enableGlow
              glowStyle="soft"
              style={styles.primaryBtn}
            >
              <Text style={styles.primaryBtnText}>
                {props.infoMode ? Copy.actions.backToStart : Copy.actions.continue}
              </Text>
            </PressableScale>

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
      color: C.textPrimary,
    },
    headerBlock: {
      marginBottom: SR.S4,
      alignItems: "center",
    },
    h1: {
      fontFamily: fonts.extrabold,
      fontSize: rf(30),
      lineHeight: rf(30) * 1.2,
      letterSpacing: 0.4,
      color: C.fg,
      textAlign: "center",
      textTransform: "uppercase",
      marginBottom: rs(6),
    },
    subtitle: {
      ...T.meta(C),
      color: C.muted,
      textAlign: "center",
      letterSpacing: 0.4,
      maxWidth: 280,
    },
    cardsStack: {
      gap: SR.S2,
      marginBottom: SR.S4,
    },
    featureCard: {
      borderWidth: 1,
      borderColor: tokens.dividerSubtle,
      borderRadius: rs(14),
      backgroundColor: tokens.surfaceRaised,
      padding: SR.S3,
      ...tokens.shadowSoft,
    },
    ctaBlock: {
      gap: SR.S2,
    },
    primaryBtn: {
      minHeight: rs(54),
      backgroundColor: C.fg,
      borderRadius: R.md,
      alignItems: "center",
      justifyContent: "center",
      shadowColor: C.fg,
      shadowOpacity: 0.22,
      shadowRadius: 14,
      shadowOffset: { width: 0, height: 6 },
      elevation: 4,
    },
    primaryBtnText: {
      ...T.button(C),
      color: C.bg,
      fontFamily: fonts.extrabold,
      letterSpacing: 0.4,
      includeFontPadding: false,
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
