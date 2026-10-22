import React, { useEffect, useRef, useState } from "react";
import type { HealthFailure } from "../api/health";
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
  /** Why the health check failed; absent for other bootstrap errors. */
  reason?: HealthFailure;
  onRetry: () => void;
}>;

/** Matches the "tries again every 15 seconds" promise in offline.serverDownBody. */
const AUTO_RETRY_S = 15;

function copyFor(reason: HealthFailure | undefined, fallback: string): { title: string; body: string } {
  switch (reason) {
    case "device-offline":
      return { title: Copy.offline.deviceOfflineTitle, body: Copy.offline.deviceOfflineBody };
    case "server-down":
      return { title: Copy.offline.serverDownTitle, body: Copy.offline.serverDownBody };
    case "degraded":
      return { title: Copy.offline.degradedTitle, body: Copy.offline.degradedBody };
    case "daily-limit":
      return { title: Copy.offline.dailyLimitTitle, body: Copy.offline.dailyLimitBody };
    default:
      return { title: Copy.offline.title, body: fallback };
  }
}

const BARS: Array<{ height: number; peakAt: number }> = [
  { height: rs(10), peakAt: 0.7 },
  { height: rs(16), peakAt: 0.5 },
  { height: rs(22), peakAt: 0.3 },
  { height: rs(30), peakAt: 0.1 },
];
const BAR_WIDTH = rs(7);
const BAR_GAP = rs(5);
const BAR_RADIUS = rs(3);

const OPACITY_LOW = 0.12;
const OPACITY_HIGH = 0.40;

export function OfflineScreen(props: Props): React.ReactElement {
  const { colors: C } = useAppTheme();
  const styles = React.useMemo(() => createStyles(C), [C]);
  const { reduceMotion } = useReduceMotion();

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

  const scanTranslateY = scanAnim.interpolate({
    inputRange: [0, 1],
    outputRange: [0, rs(30)],
  });
  const scanOpacity = scanAnim.interpolate({
    inputRange: [0, 0.15, 0.85, 1],
    outputRange: [0, 0.55, 0.55, 0],
  });

  const { title, body } = copyFor(props.reason, props.errorMessage ?? Copy.offline.defaultError);

  // Health failures retry on their own, except the daily limit, which won't lift before midnight UTC.
  const autoRetry = props.reason === "device-offline" || props.reason === "server-down" || props.reason === "degraded";
  const [secondsLeft, setSecondsLeft] = useState(AUTO_RETRY_S);
  const { onRetry } = props;
  useEffect(() => {
    if (!autoRetry) return;
    if (secondsLeft <= 0) {
      onRetry();
      return;
    }
    const t = setTimeout(() => setSecondsLeft((s) => s - 1), 1000);
    return () => clearTimeout(t);
  }, [autoRetry, secondsLeft, onRetry]);

  return (
    <SafeAreaView style={styles.root} edges={["top", "bottom"]}>
      <View style={styles.header}>
        <Text style={styles.brand} accessibilityRole="header">
          {Copy.app.brand}
        </Text>
      </View>

      <View style={styles.centerBlock}>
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

        <Text style={styles.signalLabel} accessibilityElementsHidden>
          {Copy.offline.hint}
        </Text>
        <Text style={styles.title} accessibilityRole="header">{title}</Text>
        <Text style={styles.description}>{body}</Text>
        {autoRetry ? (
          <Text style={styles.signalLabel} accessibilityLiveRegion="polite">
            {secondsLeft > 0 ? Copy.offline.retryingIn(secondsLeft) : Copy.offline.checking}
          </Text>
        ) : null}
      </View>

      <View style={styles.footer}>
        <Pressable
          style={({ pressed }) => [styles.retryBtn, pressed && styles.retryBtnPressed]}
          onPress={props.onRetry}
          accessibilityRole="button"
          accessibilityLabel={Copy.offline.retryLabel}
          accessibilityHint={Copy.offline.retryHint}
        >
          <Text style={styles.retryBtnText}>{Copy.offline.retryLabel}</Text>
        </Pressable>
      </View>
    </SafeAreaView>
  );
}

function createStyles(C: MatrixColors): ReturnType<typeof StyleSheet.create> {
  const barsWidth = BARS.length * BAR_WIDTH + (BARS.length - 1) * BAR_GAP;
  const barsHeight = rs(30);

  return StyleSheet.create({
    root: {
      flex: 1,
      backgroundColor: C.bg,
    },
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
      marginRight: -5,
    },
    centerBlock: {
      flex: 1,
      alignItems: "center",
      justifyContent: "center",
      paddingHorizontal: SR.S6,
      gap: SR.S4,
    },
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
      letterSpacing: 2,
      color: C.muted,
      opacity: 0.6,
      textTransform: "uppercase",
      marginTop: -SR.S2,
    },
    title: {
      ...T.h2(C),
      textAlign: "center",
    },
    description: {
      ...T.body(C),
      color: C.muted,
      textAlign: "center",
      lineHeight: rs(22),
    },
    footer: {
      paddingHorizontal: SR.S5,
      paddingBottom: SR.S6,
      alignItems: "stretch",
    },
    retryBtn: {
      backgroundColor: C.fg,
      borderRadius: rs(16),
      paddingVertical: rs(16),
      alignItems: "center",
    },
    retryBtnPressed: {
      opacity: 0.78,
    },
    retryBtnText: {
      fontFamily: fonts.semibold,
      fontSize: rf(15),
      letterSpacing: 0.2,
      color: "#FFFFFF",
    },
  });
}
