import React from "react";
import {
    Animated,
    Easing,
    StyleSheet,
    View
} from "react-native";
import { useReduceMotion } from "../../hooks/useReduceMotion";
import { type MatrixColors } from "../../styles/theme";
import { useAppTheme } from "../../theme/AppThemeContext";

// Two independent breathing loops at different tempos give the atmosphere
// a living, organic quality rather than a mechanical pulse.
// Tighter scale range (0.94↔1.05) avoids the exaggerated pop on small screens.
const TEMPO_A_MS = 7200;   // slow main breath
const TEMPO_B_MS = 10400;  // slower secondary drift

export function AmbientBackground(): React.ReactElement {
  const { colors: C } = useAppTheme();
  const { reduceMotion } = useReduceMotion();
  const styles = React.useMemo(() => createStyles(C), [C]);

  const pulseA = React.useRef(new Animated.Value(1)).current;
  const pulseB = React.useRef(new Animated.Value(1)).current;

  React.useEffect(() => {
    if (reduceMotion) {
      pulseA.stopAnimation();
      pulseB.stopAnimation();
      pulseA.setValue(1);
      pulseB.setValue(1);
      return;
    }

    const loopA = Animated.loop(
      Animated.sequence([
        Animated.timing(pulseA, {
          toValue: 0.94,
          duration: TEMPO_A_MS,
          easing: Easing.inOut(Easing.sin),
          useNativeDriver: true,
        }),
        Animated.timing(pulseA, {
          toValue: 1.05,
          duration: TEMPO_A_MS,
          easing: Easing.inOut(Easing.sin),
          useNativeDriver: true,
        }),
      ]),
    );

    // Start B slightly offset so they're out of phase with each other
    const loopB = Animated.loop(
      Animated.sequence([
        Animated.timing(pulseB, {
          toValue: 1.05,
          duration: TEMPO_B_MS,
          easing: Easing.inOut(Easing.sin),
          useNativeDriver: true,
        }),
        Animated.timing(pulseB, {
          toValue: 0.94,
          duration: TEMPO_B_MS,
          easing: Easing.inOut(Easing.sin),
          useNativeDriver: true,
        }),
      ]),
    );

    loopA.start();
    // 2.4s offset so A and B breathe independently
    const delay = setTimeout(() => loopB.start(), 2400);

    return () => {
      clearTimeout(delay);
      loopA.stop();
      loopB.stop();
      pulseA.stopAnimation();
      pulseB.stopAnimation();
    };
  }, [pulseA, pulseB, reduceMotion]);

  return (
    <View pointerEvents="none" style={styles.layer}>
      {/* Primary glow: top-left, large, lime green */}
      <Animated.View
        style={[styles.glowTopLeft, { transform: [{ scale: pulseA }] }]}
      />
      {/* Secondary glow: bottom-right, olive */}
      <Animated.View
        style={[
          styles.glowBottomRight,
          {
            transform: [
              {
                scale: pulseA.interpolate({
                  inputRange: [0.94, 1.05],
                  outputRange: [1.05, 0.94],
                }),
              },
            ],
          },
        ]}
      />
      {/* Accent glow: mid-right, softer lime — the third dimension */}
      <Animated.View
        style={[styles.glowMidRight, { transform: [{ scale: pulseB }] }]}
      />
    </View>
  );
}

function createStyles(C: MatrixColors): ReturnType<typeof StyleSheet.create> {
  return StyleSheet.create({
    layer: {
      ...StyleSheet.absoluteFillObject,
      overflow: "hidden",
    },
    glowTopLeft: {
      position: "absolute",
      width: 440,
      height: 440,
      borderRadius: 999,
      top: -240,
      left: -140,
      backgroundColor: C.fg,
      opacity: 0.11,
    },
    glowBottomRight: {
      position: "absolute",
      width: 480,
      height: 480,
      borderRadius: 999,
      right: -210,
      bottom: -280,
      backgroundColor: C.olive,
      opacity: 0.13,
    },
    glowMidRight: {
      position: "absolute",
      width: 280,
      height: 280,
      borderRadius: 999,
      right: -80,
      top: "38%",
      backgroundColor: C.fg,
      opacity: 0.055,
    },
  });
}
