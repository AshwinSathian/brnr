import React, { useMemo, useRef } from "react";
import {
    Animated,
    Pressable,
    StyleSheet,
    type PressableProps,
    type PressableStateCallbackType,
    type StyleProp,
    type ViewStyle
} from "react-native";
import { useReduceMotion } from "../hooks/useReduceMotion";
import {
    getDuration, MotionCurves,
    MotionDurations,
    MotionSprings
} from "../styles/motion";
import { useAppTheme } from "../theme/AppThemeContext";
import { feedback } from "../utils/feedback";
import { sound as soundEffect } from "../utils/sound";

type Children =
  | React.ReactNode
  | ((state: PressableStateCallbackType) => React.ReactNode);

type GlowStyle = "soft" | "none";
type HapticStyle = "none" | "light" | "medium";
type PressSound = "none" | "tap";

type Props = Omit<PressableProps, "style" | "children"> & {
  style?: StyleProp<ViewStyle>;
  children: Children;
  /**
   * Scale amount when pressed.
   * Keep subtle (Matrix UI should feel crisp, not bouncy).
   */
  pressedScale?: number;
  pressScale?: number;
  enableGlow?: boolean;
  glowStyle?: GlowStyle;
  haptic?: HapticStyle;
  sound?: PressSound;
  disabledOpacity?: number;
};

export function PressableScale({
  style,
  children,
  pressScale,
  pressedScale = 0.97,
  enableGlow = false,
  glowStyle = "none",
  haptic = "none",
  sound = "none",
  disabledOpacity = 1,
  disabled,
  onPressIn,
  onPressOut,
  ...rest
}: Props): React.ReactElement {
  const { reduceMotion } = useReduceMotion();
  const { tokens } = useAppTheme();
  const scale = useRef(new Animated.Value(1)).current;
  const glowOpacity = useRef(new Animated.Value(0)).current;
  const resolvedPressScale = pressScale ?? pressedScale;
  const glowEnabled = enableGlow && glowStyle === "soft";
  const resolvedBorderRadius = useMemo(() => {
    const flattened = StyleSheet.flatten(style);
    return typeof flattened?.borderRadius === "number" ? flattened.borderRadius : 12;
  }, [style]);

  const animateScaleTo = (toValue: number) => {
    Animated.spring(scale, {
      toValue,
      useNativeDriver: true,
      speed: MotionSprings.interactive.speed,
      bounciness: MotionSprings.interactive.bounciness,
    }).start();
  };

  const animateGlowTo = (toValue: number) => {
    Animated.timing(glowOpacity, {
      toValue,
      duration: getDuration(MotionDurations.fast, reduceMotion),
      easing: MotionCurves.out,
      useNativeDriver: true,
    }).start();
  };

  const runFeedback = (): void => {
    if (disabled) return;
    if (haptic === "light") feedback.tap();
    if (haptic === "medium") feedback.mediumTap();
    if (sound === "tap") soundEffect.playSendTick();
  };

  const animatedStyle = useMemo(
    () => ({
      transform: [{ scale }],
    }),
    [scale],
  );

  React.useEffect(() => {
    if (!disabled && !reduceMotion) return;
    scale.stopAnimation();
    scale.setValue(1);
    glowOpacity.stopAnimation();
    glowOpacity.setValue(0);
  }, [disabled, glowOpacity, reduceMotion, scale]);

  return (
    <Pressable
      disabled={disabled}
      onPressIn={(e) => {
        if (!disabled && !reduceMotion) {
          animateScaleTo(resolvedPressScale);
          if (glowEnabled) animateGlowTo(1);
        }
        runFeedback();
        onPressIn?.(e);
      }}
      onPressOut={(e) => {
        if (!reduceMotion) animateScaleTo(1);
        if (glowEnabled && !reduceMotion) animateGlowTo(0);
        onPressOut?.(e);
      }}
      {...rest}
    >
      {(state) => {
        const resolvedChildren =
          typeof children === "function" ? children(state) : children;

        // Important: Animated.View's children typing doesn't accept a render-function,
        // so we resolve it here and only pass ReactNode to Animated.View.
        return (
          <Animated.View
            style={[
              style,
              animatedStyle,
              disabled ? { opacity: disabledOpacity } : null,
              state.pressed && !disabled ? styles.pressed : null,
            ]}
          >
            {glowEnabled ? (
              <Animated.View
                pointerEvents="none"
                style={[
                  styles.glow,
                  tokens.shadowSoft,
                  {
                    borderRadius: resolvedBorderRadius,
                    backgroundColor: tokens.glowSoft,
                    opacity: glowOpacity,
                  },
                ]}
              />
            ) : null}
            {resolvedChildren}
          </Animated.View>
        );
      }}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  pressed: {
    opacity: 0.94,
  },
  glow: {
    ...StyleSheet.absoluteFillObject,
  },
});
