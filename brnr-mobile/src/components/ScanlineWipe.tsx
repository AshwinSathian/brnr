import React from "react";
import { StyleSheet, View } from "react-native";
import Reanimated, {
  interpolate,
  useAnimatedStyle,
  type SharedValue,
} from "react-native-reanimated";
import { type MatrixColors } from "../styles/theme";
import { useAppTheme } from "../theme/AppThemeContext";

type Props = Readonly<{
  progress: SharedValue<number>;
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

  const veilStyle = useAnimatedStyle(() => ({
    opacity: interpolate(props.progress.value, [0, 0.3, 1], [0, 1, 0]),
  }));

  const scanlineStyle = useAnimatedStyle(
    () => ({
      opacity: interpolate(props.progress.value, [0, 0.12, 0.88, 1], [0, 1, 1, 0]),
      transform: [
        {
          translateY: interpolate(
            props.progress.value,
            [0, 1],
            [-BAND_HEIGHT, props.height + BAND_HEIGHT],
          ),
        },
      ],
    }),
    [props.height],
  );

  return (
    <View pointerEvents="none" style={styles.overlay}>
      <Reanimated.View style={[styles.veil, veilStyle]} />
      <Reanimated.View style={[styles.scanline, scanlineStyle]} />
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
