import { MaterialIcons } from "@expo/vector-icons";
import React, { useEffect, useRef } from "react";
import { Animated, StyleSheet, type StyleProp, type ViewStyle } from "react-native";
import { useReduceMotion } from "../hooks/useReduceMotion";
import { Copy } from "../styles/microcopy";
import { getDuration, MotionDurations } from "../styles/motion";
import { rs } from "../styles/scale";
import { useAppTheme } from "../theme/AppThemeContext";

export type LockState = "locked" | "unlocked" | "verifying";

type Props = Readonly<{
  state: LockState;
  size?: number;
  style?: StyleProp<ViewStyle>;
}>;

const ICON_MAP: Record<LockState, React.ComponentProps<typeof MaterialIcons>["name"]> = {
  locked:    "lock",
  unlocked:  "lock-open",
  verifying: "autorenew",
};

const A11Y_LABELS: Record<LockState, string> = {
  locked:    Copy.components.lockIcon.locked,
  unlocked:  Copy.components.lockIcon.unlocked,
  verifying: Copy.components.lockIcon.verifying,
};

export function AnimatedLockIcon({ state, size = rs(18), style }: Props): React.ReactElement {
  const { colors: C } = useAppTheme();
  const { reduceMotion } = useReduceMotion();
  const opacity = useRef(new Animated.Value(1)).current;
  const spinAnim = useRef(new Animated.Value(0)).current;
  const prevState = useRef<LockState>(state);

  useEffect(() => {
    if (state === prevState.current) return;
    prevState.current = state;

    if (reduceMotion) return;

    Animated.sequence([
      Animated.timing(opacity, {
        toValue: 0,
        duration: getDuration(MotionDurations.micro, reduceMotion),
        useNativeDriver: true,
      }),
      Animated.timing(opacity, {
        toValue: 1,
        duration: getDuration(MotionDurations.fast, reduceMotion),
        useNativeDriver: true,
      }),
    ]).start();
  }, [state, opacity, reduceMotion]);

  useEffect(() => {
    if (state !== "verifying" || reduceMotion) {
      spinAnim.stopAnimation();
      spinAnim.setValue(0);
      return;
    }

    const loop = Animated.loop(
      Animated.timing(spinAnim, {
        toValue: 1,
        duration: 1200,
        useNativeDriver: true,
      }),
    );
    loop.start();
    return () => loop.stop();
  }, [state, spinAnim, reduceMotion]);

  const spin = spinAnim.interpolate({
    inputRange:  [0, 1],
    outputRange: ["0deg", "360deg"],
  });

  const iconColor =
    state === "locked"    ? C.indigo :
    state === "unlocked"  ? C.warning :
    C.text3;

  return (
    <Animated.View
      style={[styles.root, style, { opacity }]}
      accessibilityLabel={A11Y_LABELS[state]}
      accessibilityRole="image"
    >
      <Animated.View style={state === "verifying" ? { transform: [{ rotate: spin }] } : undefined}>
        <MaterialIcons name={ICON_MAP[state]} size={size} color={iconColor} />
      </Animated.View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  root: {
    alignItems: "center",
    justifyContent: "center",
  },
});
