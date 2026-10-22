import React, { useEffect, useMemo, useRef } from "react";
import { Animated, StyleSheet, View, type StyleProp, type ViewStyle } from "react-native";
import { useReduceMotion } from "../hooks/useReduceMotion";
import { Copy } from "../styles/microcopy";
import { type MatrixColors } from "../styles/theme";
import { useAppTheme } from "../theme/AppThemeContext";

type Props = Readonly<{
  style?: StyleProp<ViewStyle>;
}>;

const DOT_SIZE = 7;
const DOT_TRAVEL = -6;
const LOOP_DURATION = 1400;

// Three dots share a single Animated.loop — no drift over long sessions.
// Each dot's active window is a 0.40-wide segment, offset by 0.27 per dot.
export function TypingIndicator({ style }: Props): React.ReactElement {
  const { colors: C } = useAppTheme();
  const { reduceMotion } = useReduceMotion();
  const styles = useMemo(() => createStyles(C), [C]);
  const master = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    if (reduceMotion) {
      master.setValue(0);
      return;
    }
    const loop = Animated.loop(
      Animated.timing(master, {
        toValue: 1,
        duration: LOOP_DURATION,
        useNativeDriver: true,
      }),
    );
    loop.start();
    return () => loop.stop();
  }, [master, reduceMotion]);

  const dot1Y = master.interpolate({
    inputRange:  [0.00, 0.20, 0.40, 1.00],
    outputRange: [0,    DOT_TRAVEL, 0, 0],
    extrapolate: "clamp",
  });
  const dot2Y = master.interpolate({
    inputRange:  [0.00, 0.27, 0.47, 0.67, 1.00],
    outputRange: [0,    0, DOT_TRAVEL, 0, 0],
    extrapolate: "clamp",
  });
  const dot3Y = master.interpolate({
    inputRange:  [0.00, 0.54, 0.74, 0.94, 1.00],
    outputRange: [0,    0, DOT_TRAVEL, 0, 0],
    extrapolate: "clamp",
  });

  return (
    <View
      style={[styles.root, style]}
      accessibilityLabel={Copy.components.typingIndicator}
      accessibilityLiveRegion="polite"
    >
      <Animated.View style={[styles.dot, { transform: [{ translateY: dot1Y }] }]} />
      <Animated.View style={[styles.dot, { transform: [{ translateY: dot2Y }] }]} />
      <Animated.View style={[styles.dot, { transform: [{ translateY: dot3Y }] }]} />
    </View>
  );
}

function createStyles(C: MatrixColors): ReturnType<typeof StyleSheet.create> {
  return StyleSheet.create({
    root: {
      flexDirection: "row",
      alignItems: "center",
      gap: 5,
      paddingHorizontal: 14,
      paddingVertical: 12,
    },
    dot: {
      width: DOT_SIZE,
      height: DOT_SIZE,
      borderRadius: DOT_SIZE / 2,
      backgroundColor: C.text3,
    },
  });
}
