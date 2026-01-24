import React, { useMemo, useRef } from "react";
import {
  Animated,
  Pressable,
  type PressableProps,
  type PressableStateCallbackType,
  type StyleProp,
  type ViewStyle,
} from "react-native";

type Children =
  | React.ReactNode
  | ((state: PressableStateCallbackType) => React.ReactNode);

type Props = Omit<PressableProps, "style" | "children"> & {
  style?: StyleProp<ViewStyle>;
  children: Children;
  /**
   * Scale amount when pressed.
   * Keep subtle (Matrix UI should feel crisp, not bouncy).
   */
  pressedScale?: number;
};

export function PressableScale({
  style,
  children,
  pressedScale = 0.97,
  disabled,
  onPressIn,
  onPressOut,
  ...rest
}: Props): React.ReactElement {
  const scale = useRef(new Animated.Value(1)).current;

  const animateTo = (toValue: number) => {
    Animated.spring(scale, {
      toValue,
      useNativeDriver: true,
      speed: 28,
      bounciness: 0,
    }).start();
  };

  const animatedStyle = useMemo(
    () => ({
      transform: [{ scale }],
    }),
    [scale],
  );

  return (
    <Pressable
      disabled={disabled}
      onPressIn={(e) => {
        if (!disabled) animateTo(pressedScale);
        onPressIn?.(e);
      }}
      onPressOut={(e) => {
        animateTo(1);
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
          <Animated.View style={[style, animatedStyle]}>
            {resolvedChildren}
          </Animated.View>
        );
      }}
    </Pressable>
  );
}
