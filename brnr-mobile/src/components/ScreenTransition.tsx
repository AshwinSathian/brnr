/**
 * ScreenTransition — Spatial navigation transitions between screens.
 *
 * Transition types:
 *   "push"    — new screen slides in from right, old screen scales/dims behind
 *   "pop"     — reverse of push
 *   "fade"    — simple cross-fade (onboarding overlay)
 *   "none"    — instant, no animation (reduce-motion)
 *
 * Usage: wrap each screen in <ScreenTransition> and toggle `visible`.
 * Both the entering and leaving screen are rendered simultaneously during
 * the transition so the parallax effect works correctly.
 *
 * Design decisions:
 *   - useNativeDriver: true throughout — all transforms run on the UI thread
 *   - "pop" is literally the push curve reversed — same easing, same durations
 *   - Push duration is 300ms (standard iOS feel)
 *   - Fade is 200ms (light, non-structural transitions)
 *   - bounciness: 0 — structural navigation should not bounce
 */
import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { Animated, Dimensions, StyleSheet } from "react-native";
import { useReduceMotion } from "../hooks/useReduceMotion";
import { MotionCurves } from "../styles/motion";

export type TransitionType = "push" | "pop" | "fade" | "none";

type Props = Readonly<{
  visible: boolean;
  type: TransitionType;
  children: React.ReactNode;
  /** Called when the leave animation finishes and this screen is fully hidden */
  onHidden?: () => void;
}>;

const PUSH_DURATION = 300;
const FADE_DURATION = 200;
const SCREEN_WIDTH = Dimensions.get("window").width;

export function ScreenTransition(props: Props): React.ReactElement | null {
  const { reduceMotion } = useReduceMotion();
  const { visible, type, children, onHidden } = props;

  // mounted drives whether we render at all
  const [mounted, setMounted] = useState(visible);

  const opacity = useRef(new Animated.Value(visible ? 1 : 0)).current;
  const translateX = useRef(
    new Animated.Value(visible ? 0 : SCREEN_WIDTH),
  ).current;
  const scale = useRef(new Animated.Value(visible ? 1 : 0.96)).current;

  const enterAnimation = useCallback((): Animated.CompositeAnimation => {
    if (reduceMotion || type === "none") {
      opacity.setValue(1);
      translateX.setValue(0);
      scale.setValue(1);
      return Animated.delay(0); // no-op composite
    }

    if (type === "fade") {
      opacity.setValue(0);
      return Animated.timing(opacity, {
        toValue: 1,
        duration: FADE_DURATION,
        easing: MotionCurves.out,
        useNativeDriver: true,
      });
    }

    // push — slide in from right, reveal from black
    opacity.setValue(0);
    translateX.setValue(SCREEN_WIDTH);
    scale.setValue(1);
    return Animated.parallel([
      Animated.timing(opacity, {
        toValue: 1,
        duration: PUSH_DURATION * 0.4,
        easing: MotionCurves.out,
        useNativeDriver: true,
      }),
      Animated.timing(translateX, {
        toValue: 0,
        duration: PUSH_DURATION,
        easing: MotionCurves.out,
        useNativeDriver: true,
      }),
    ]);
  }, [opacity, reduceMotion, scale, translateX, type]);

  const leaveAnimation = useCallback(
    (onDone: () => void): void => {
      if (reduceMotion || type === "none") {
        opacity.setValue(0);
        translateX.setValue(type === "pop" ? 0 : SCREEN_WIDTH);
        scale.setValue(0.96);
        onDone();
        return;
      }

      if (type === "fade") {
        Animated.timing(opacity, {
          toValue: 0,
          duration: FADE_DURATION,
          easing: MotionCurves.out,
          useNativeDriver: true,
        }).start(({ finished }) => {
          if (finished) onDone();
        });
        return;
      }

      if (type === "pop") {
        // pop — slide current screen back out to the right
        Animated.parallel([
          Animated.timing(opacity, {
            toValue: 0,
            duration: PUSH_DURATION * 0.5,
            easing: MotionCurves.inOut,
            useNativeDriver: true,
          }),
          Animated.timing(translateX, {
            toValue: SCREEN_WIDTH,
            duration: PUSH_DURATION,
            easing: MotionCurves.inOut,
            useNativeDriver: true,
          }),
        ]).start(({ finished }) => {
          if (finished) onDone();
        });
        return;
      }

      // push — departing screen scales down and dims
      Animated.parallel([
        Animated.timing(opacity, {
          toValue: 0,
          duration: PUSH_DURATION * 0.5,
          easing: MotionCurves.inOut,
          useNativeDriver: true,
        }),
        Animated.timing(scale, {
          toValue: 0.96,
          duration: PUSH_DURATION,
          easing: MotionCurves.inOut,
          useNativeDriver: true,
        }),
      ]).start(({ finished }) => {
        if (finished) onDone();
      });
    },
    [opacity, reduceMotion, scale, translateX, type],
  );

  useEffect(() => {
    if (visible) {
      setMounted(true);
    }
  }, [visible]);

  useEffect(() => {
    if (!mounted) return;

    if (visible) {
      enterAnimation().start();
    } else {
      leaveAnimation(() => {
        setMounted(false);
        onHidden?.();
      });
    }
  }, [mounted, visible, enterAnimation, leaveAnimation, onHidden]);

  // Must be declared before the early return to satisfy Rules of Hooks.
  const animatedStyle = useMemo(() => {
    if (reduceMotion || type === "none") return {};
    if (type === "fade") return { opacity };
    if (type === "pop") {
      return { opacity, transform: [{ translateX }] };
    }
    // push: entering screen uses translateX; departing uses scale
    return { opacity, transform: [{ translateX }, { scale }] };
  }, [opacity, reduceMotion, scale, translateX, type]);

  if (!mounted) return null;

  return (
    <Animated.View style={[StyleSheet.absoluteFill, animatedStyle]}>
      {children}
    </Animated.View>
  );
}
