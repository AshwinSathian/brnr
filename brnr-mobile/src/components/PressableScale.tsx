import React, { useMemo, useRef } from "react";
import {
  Animated,
  Pressable,
  type PressableProps,
  type StyleProp,
  type ViewStyle,
} from "react-native";

type Props = Omit<PressableProps, "style"> &
  Readonly<{
    style?: StyleProp<ViewStyle>;
    pressedScale?: number;
  }>;

/**
 * Minimal, library-free micro-interaction:
 * scales down a bit on press-in and restores on press-out.
 */
export function PressableScale(props: Props): React.ReactElement {
  const {
    pressedScale = 0.97,
    style,
    onPressIn,
    onPressOut,
    children,
    ...rest
  } = props;

  const scale = useRef(new Animated.Value(1)).current;

  const animatedStyle = useMemo(() => ({ transform: [{ scale }] }), [scale]);

  function animate(to: number): void {
    Animated.timing(scale, {
      toValue: to,
      duration: 90,
      useNativeDriver: true,
    }).start();
  }

  return (
    <Pressable
      {...rest}
      onPressIn={(e) => {
        animate(pressedScale);
        onPressIn?.(e);
      }}
      onPressOut={(e) => {
        animate(1);
        onPressOut?.(e);
      }}
    >
      <Animated.View style={[style, animatedStyle]}>{children}</Animated.View>
    </Pressable>
  );
}
