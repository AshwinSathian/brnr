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

const AMBIENT_MIN = 0.88;
const AMBIENT_MAX = 1.08;
const AMBIENT_DURATION_MS = 5200;

export function AmbientBackground(): React.ReactElement {
  const { colors: C } = useAppTheme();
  const { reduceMotion } = useReduceMotion();
  const styles = React.useMemo(() => createStyles(C), [C]);
  const pulse = React.useRef(new Animated.Value(1)).current;

  React.useEffect(() => {
    if (reduceMotion) {
      pulse.stopAnimation();
      pulse.setValue(1);
      return;
    }

    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(pulse, {
          toValue: AMBIENT_MIN,
          duration: AMBIENT_DURATION_MS,
          easing: Easing.inOut(Easing.sin),
          useNativeDriver: true,
        }),
        Animated.timing(pulse, {
          toValue: AMBIENT_MAX,
          duration: AMBIENT_DURATION_MS,
          easing: Easing.inOut(Easing.sin),
          useNativeDriver: true,
        }),
      ]),
    );
    loop.start();

    return () => {
      loop.stop();
      pulse.stopAnimation();
      pulse.setValue(1);
    };
  }, [pulse, reduceMotion]);

  return (
    <View pointerEvents="none" style={styles.layer}>
      <Animated.View
        style={[
          styles.glowTop,
          {
            transform: [{ scale: pulse }],
          },
        ]}
      />
      <Animated.View
        style={[
          styles.glowBottom,
          {
            transform: [
              {
                scale: pulse.interpolate({
                  inputRange: [AMBIENT_MIN, AMBIENT_MAX],
                  outputRange: [1.04, 0.96],
                }),
              },
            ],
          },
        ]}
      />
      <View style={styles.veil} />
    </View>
  );
}

function createStyles(C: MatrixColors): ReturnType<typeof StyleSheet.create> {
  return StyleSheet.create({
    layer: {
      ...StyleSheet.absoluteFillObject,
      overflow: "hidden",
    },
    glowTop: {
      position: "absolute",
      width: 380,
      height: 380,
      borderRadius: 999,
      top: -220,
      left: -90,
      backgroundColor: C.fg,
      opacity: 0.07,
    },
    glowBottom: {
      position: "absolute",
      width: 420,
      height: 420,
      borderRadius: 999,
      right: -180,
      bottom: -260,
      backgroundColor: C.olive,
      opacity: 0.09,
    },
    veil: {
      ...StyleSheet.absoluteFillObject,
      backgroundColor: C.bg,
      opacity: 0.14,
    },
  });
}
