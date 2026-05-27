import React from "react";
import { Animated, StyleSheet, View } from "react-native";
import { type MatrixColors } from "../styles/theme";
import { useAppTheme } from "../theme/AppThemeContext";

type Props = Readonly<{
  progress: Animated.Value;
  height: number;
}>;

const BAND_HEIGHT = 34;

function toRgba(hex: string, alpha: number): string {
  const match = /^#?([0-9a-f]{6})$/i.exec(hex);
  if (!match) return `rgba(255,92,58,${alpha})`;
  const int = Number.parseInt(match[1], 16);
  const r = (int >> 16) & 255;
  const g = (int >> 8) & 255;
  const b = int & 255;
  return `rgba(${r},${g},${b},${alpha})`;
}

export function ScanlineWipe(props: Props): React.ReactElement {
  const { colors: C } = useAppTheme();
  const styles = React.useMemo(() => createStyles(C), [C]);

  const translateY = props.progress.interpolate({
    inputRange: [0, 1],
    outputRange: [-BAND_HEIGHT, props.height + BAND_HEIGHT],
  });

  const veilOpacity = props.progress.interpolate({
    inputRange: [0, 0.3, 1],
    outputRange: [0, 1, 0],
  });

  const lineOpacity = props.progress.interpolate({
    inputRange: [0, 0.12, 0.88, 1],
    outputRange: [0, 1, 1, 0],
  });

  return (
    <View pointerEvents="none" style={styles.overlay}>
      <Animated.View style={[styles.veil, { opacity: veilOpacity }]} />
      <Animated.View
        style={[
          styles.scanline,
          {
            opacity: lineOpacity,
            transform: [{ translateY }],
          },
        ]}
      />
    </View>
  );
}

function createStyles(C: MatrixColors): ReturnType<typeof StyleSheet.create> {
  return StyleSheet.create({
    overlay: {
      ...StyleSheet.absoluteFillObject,
      overflow: "hidden",
      zIndex: 10,
    },
    veil: {
      ...StyleSheet.absoluteFillObject,
      backgroundColor: toRgba(C.fg, 0.10),
    },
    scanline: {
      position: "absolute",
      left: 0,
      right: 0,
      height: BAND_HEIGHT,
      borderTopWidth: 1,
      borderBottomWidth: 1,
      borderTopColor: toRgba(C.ember, 0.45),
      borderBottomColor: toRgba(C.ember, 0.75),
      backgroundColor: toRgba(C.emberMid, 0.25),
      shadowColor: C.ember,
      shadowOpacity: 0.2,
      shadowRadius: 8,
      shadowOffset: { width: 0, height: 0 },
      elevation: 2,
    },
  });
}
