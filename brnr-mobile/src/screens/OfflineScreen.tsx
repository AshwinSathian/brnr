import React, { useEffect, useRef } from "react";
import {
  Animated,
  Easing,
  Pressable,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useReduceMotion } from "../hooks/useReduceMotion";
import { Copy } from "../styles/microcopy";
import { rf, rs } from "../styles/scale";
import { SR } from "../styles/spacing";
import { fonts, type MatrixColors } from "../styles/theme";
import { T } from "../styles/typography";
import { useAppTheme } from "../theme/AppThemeContext";

type Props = Readonly<{
  errorMessage?: string;
  onRetry: () => void;
}>;

// Signal bar definitions: [height, peakAt] — peakAt is where in the 0→1 cycle this bar glows brightest.
// Right-to-left drain effect: tallest bar (rightmost) loses signal first.
const BARS: Array<{ height: number; peakAt: number }> = [
  { height: rs(10), peakAt: 0.7 },
  { height: rs(16), peakAt: 0.5 },
  { height: rs(22), peakAt: 0.3 },
  { height: rs(30), peakAt: 0.1 },
];
const BAR_WIDTH = rs(7);
const BAR_GAP = rs(5);
const BAR_RADIUS = rs(3);

// Opacity floor/ceiling for animated bars
const OPACITY_LOW = 0.1;
const OPACITY_HIGH = 0.35;

export function OfflineScreen(props: Props): React.ReactElement {
  const { colors: C } = useAppTheme();
  const styles = React.useMemo(() => createStyles(C), [C]);
  const { reduceMotion } = useReduceMotion();

  // Single driver (0 → 1 → 0, looping)
  const driveAnim = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    if (reduceMotion) {
      driveAnim.setValue(0);
      return;
    }

    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(driveAnim, {
          toValue: 1,
          duration: 2600,
          easing: Easing.inOut(Easing.sin),
          useNativeDriver: true,
        }),
        Animated.timing(driveAnim, {
          toValue: 0,
          duration: 2600,
          easing: Easing.inOut(Easing.sin),
          useNativeDriver: true,
        }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [driveAnim, reduceMotion]);

  // Each bar gets its own opacity interpolation, peaking at different cycle points
  const barOpacities = BARS.map(({ peakAt }) => {
    const spread = 0.35;
    const lo = Math.max(0, peakAt - spread);
    const hi = Math.min(1, peakAt + spread);
    return driveAnim.interpolate({
      inputRange: [0, lo, peakAt, hi, 1].filter((v, i, a) => i === 0 || v > a[i - 1]),
      outputRange: (() => {
        const pts = [0, lo, peakAt, hi, 1].filter((v, i, a) => i === 0 || v > a[i - 1]);
        return pts.map((t) => {
          const dist = Math.abs(t - peakAt) / spread;
          return OPACITY_LOW + (OPACITY_HIGH - OPACITY_LOW) * Math.max(0, 1 - dist);
        });
      })(),
      extrapolate: "clamp",
    });
  });

  // Subtle scan-line: a thin horizontal bar that slides down the signal column
  const scanAnim = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (reduceMotion) return;

    const loop = Animated.loop(
      Animated.timing(scanAnim, {
        toValue: 1,
        duration: 3200,
        easing: Easing.linear,
        useNativeDriver: true,
      }),
    );
    loop.start();
    return () => loop.stop();
  }, [scanAnim, reduceMotion]);

  // Scan line moves from top to bottom of the signal bars area (rs(30) tall)
  const scanTranslateY = scanAnim.interpolate({
    inputRange: [0, 1],
    outputRange: [0, rs(30)],
  });
  const scanOpacity = scanAnim.interpolate({
    inputRange: [0, 0.15, 0.85, 1],
    outputRange: [0, 0.55, 0.55, 0],
  });

  const errorText = props.errorMessage ?? Copy.offline.defaultError;

  return (
    <SafeAreaView style={styles.root} edges={["top", "bottom"]}>
      {/* Brand mark — deliberately quiet at the top */}
      <View style={styles.header}>
        <Text style={styles.brand} accessibilityRole="header">
          {Copy.app.brand}
        </Text>
      </View>

      {/* Center: signal graphic + messaging */}
      <View style={styles.centerBlock}>
        {/* Signal bars graphic */}
        <View style={styles.signalOuter}>
          <View style={styles.barsRow}>
            {BARS.map((bar, i) => (
              <Animated.View
                key={i}
                style={[
                  styles.bar,
                  { height: bar.height, opacity: reduceMotion ? OPACITY_LOW : barOpacities[i] },
                ]}
              />
            ))}
          </View>

          {/* Horizontal scan line that sweeps down across the bars */}
          {!reduceMotion && (
            <Animated.View
              style={[
                styles.scanLine,
                {
                  opacity: scanOpacity,
                  transform: [{ translateY: scanTranslateY }],
                },
              ]}
              pointerEvents="none"
            />
          )}
        </View>

        {/* "SIGNAL LOST" label — small caps, muted */}
        <Text style={styles.signalLabel} accessibilityElementsHidden>
          {Copy.offline.hint}
        </Text>

        {/* Main title */}
        <Text style={styles.title}>{Copy.offline.title}</Text>

        {/* Dynamic error description from bootstrap */}
        <Text style={styles.description}>{errorText}</Text>
      </View>

      {/* Footer: retry CTA */}
      <View style={styles.footer}>
        <Pressable
          style={({ pressed }) => [styles.retryBtn, pressed && styles.retryBtnPressed]}
          onPress={props.onRetry}
          accessibilityRole="button"
          accessibilityLabel={Copy.offline.retryLabel}
          accessibilityHint="Attempts to reconnect to BRNR servers"
        >
          <Text style={styles.retryBtnText}>{Copy.offline.retryLabel}</Text>
        </Pressable>
      </View>
    </SafeAreaView>
  );
}

function createStyles(C: MatrixColors): ReturnType<typeof StyleSheet.create> {
  const barsWidth = BARS.length * BAR_WIDTH + (BARS.length - 1) * BAR_GAP;
  const barsHeight = rs(30); // tallest bar height

  return StyleSheet.create({
    root: {
      flex: 1,
      backgroundColor: C.bg,
    },

    // — Header —
    header: {
      alignItems: "center",
      paddingTop: SR.S5,
    },
    brand: {
      fontFamily: fonts.extrabold,
      fontSize: rs(13),
      letterSpacing: 5,
      color: C.fg,
      opacity: 0.35,
      marginRight: -5, // trim trailing letter-spacing
    },

    // — Center block —
    centerBlock: {
      flex: 1,
      alignItems: "center",
      justifyContent: "center",
      paddingHorizontal: SR.S6,
      gap: SR.S4,
    },

    // Signal bars outer container (clips scan line)
    signalOuter: {
      width: barsWidth + rs(2),
      height: barsHeight + rs(4),
      overflow: "hidden",
      alignItems: "center",
      justifyContent: "flex-end",
      marginBottom: SR.S1,
    },
    barsRow: {
      flexDirection: "row",
      alignItems: "flex-end",
      gap: BAR_GAP,
    },
    bar: {
      width: BAR_WIDTH,
      backgroundColor: C.fg,
      borderRadius: BAR_RADIUS,
    },

    // Scan line: thin horizontal stripe that sweeps over the bars
    scanLine: {
      position: "absolute",
      top: 0,
      left: -rs(4),
      right: -rs(4),
      height: rs(1),
      backgroundColor: C.fg,
    },

    signalLabel: {
      fontFamily: fonts.semibold,
      fontSize: rf(10),
      letterSpacing: 3,
      color: C.muted,
      opacity: 0.6,
      textTransform: "uppercase",
      marginTop: -SR.S2,
    },

    title: {
      ...T.h2(C),
      color: C.textPrimary,
      textAlign: "center",
    },

    description: {
      ...T.body(C),
      color: C.muted,
      textAlign: "center",
      lineHeight: rs(22),
    },

    // — Footer —
    footer: {
      paddingHorizontal: SR.S5,
      paddingBottom: SR.S6,
      alignItems: "stretch",
    },

    retryBtn: {
      backgroundColor: C.fg,
      borderRadius: rs(14),
      paddingVertical: rs(16),
      alignItems: "center",
    },
    retryBtnPressed: {
      opacity: 0.78,
    },
    retryBtnText: {
      fontFamily: fonts.bold,
      fontSize: rf(15),
      letterSpacing: 0.3,
      color: C.bg,
    },
  });
}
