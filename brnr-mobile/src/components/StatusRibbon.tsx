import React, { useEffect, useMemo, useRef } from "react";
import {
    Animated,
    StyleSheet,
    Text,
    TouchableOpacity,
    type StyleProp,
    type ViewStyle
} from "react-native";
import { useReduceMotion } from "../hooks/useReduceMotion";
import { getDuration, MotionDurations, MotionCurves } from "../styles/motion";
import { rs } from "../styles/scale";
import { SR } from "../styles/spacing";
import { type MatrixColors } from "../styles/theme";
import type { SemanticTokens } from "../styles/tokens";
import { T } from "../styles/typography";
import { useAppTheme } from "../theme/AppThemeContext";

export type RibbonKind = "info" | "warning" | "error" | "success";

type Props = Readonly<{
  kind: RibbonKind;
  message: string;
  visible: boolean;
  onPress?: () => void;
  style?: StyleProp<ViewStyle>;
}>;

export function StatusRibbon({ kind, message, visible, onPress, style }: Props): React.ReactElement {
  const { colors: C, tokens } = useAppTheme();
  const { reduceMotion } = useReduceMotion();
  const styles = useMemo(() => createStyles(C, tokens), [C, tokens]);
  const translateY = useRef(new Animated.Value(-44)).current;

  useEffect(() => {
    const toValue = visible ? 0 : -44;
    if (reduceMotion) {
      translateY.setValue(toValue);
      return;
    }
    Animated.timing(translateY, {
      toValue,
      duration: getDuration(MotionDurations.moderate, reduceMotion),
      easing: visible ? MotionCurves.out : MotionCurves.accelerate,
      useNativeDriver: true,
    }).start();
  }, [visible, translateY, reduceMotion]);

  const bg =
    kind === "error"   ? C.danger :
    kind === "warning" ? C.warning :
    kind === "success" ? C.success :
    C.ember;

  const textColor = C.text1;

  return (
    <Animated.View
      style={[styles.root, { backgroundColor: bg, transform: [{ translateY }] }, style]}
      accessibilityRole="alert"
      accessibilityLiveRegion="assertive"
      accessibilityLabel={message}
      pointerEvents={visible ? "auto" : "none"}
    >
      <TouchableOpacity
        onPress={onPress}
        disabled={!onPress}
        activeOpacity={onPress ? 0.75 : 1}
        hitSlop={8}
        style={styles.inner}
        accessible={false}
      >
        <Text style={[styles.text, { color: textColor }]} numberOfLines={1}>
          {message}
        </Text>
      </TouchableOpacity>
    </Animated.View>
  );
}

function createStyles(
  C: MatrixColors,
  tokens: SemanticTokens,
): ReturnType<typeof StyleSheet.create> {
  return StyleSheet.create({
    root: {
      position: "absolute",
      top: 0,
      left: 0,
      right: 0,
      height: 44,
      zIndex: 100,
    },
    inner: {
      flex: 1,
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      paddingHorizontal: SR.S4,
    },
    text: {
      ...T.bodyStrong(C),
      textAlign: "center",
    },
  });
}
