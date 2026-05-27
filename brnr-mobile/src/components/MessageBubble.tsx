import { LinearGradient } from "expo-linear-gradient";
import React, { useEffect, useMemo, useRef } from "react";
import {
    Animated,
    StyleSheet,
    Text,
    View,
    type StyleProp,
    type ViewStyle
} from "react-native";
import { useReduceMotion } from "../hooks/useReduceMotion";
import { getDuration, MotionSprings } from "../styles/motion";
import { rf, rs } from "../styles/scale";
import { R, type MatrixColors } from "../styles/theme";
import type { SemanticTokens } from "../styles/tokens";
import { T } from "../styles/typography";
import { useAppTheme } from "../theme/AppThemeContext";

export type BubbleSide = "sent" | "received";
export type BubbleStatus = "sending" | "sent" | "failed";

type Props = Readonly<{
  text: string;
  side: BubbleSide;
  status?: BubbleStatus;
  timestamp?: string;
  style?: StyleProp<ViewStyle>;
}>;

export function MessageBubble({
  text,
  side,
  status = "sent",
  timestamp,
  style,
}: Props): React.ReactElement {
  const { colors: C, tokens } = useAppTheme();
  const { reduceMotion } = useReduceMotion();
  const styles = useMemo(() => createStyles(C, tokens), [C, tokens]);

  const scale = useRef(new Animated.Value(reduceMotion ? 1 : 0.65)).current;
  const opacity = useRef(new Animated.Value(reduceMotion ? 1 : 0)).current;
  const translateY = useRef(new Animated.Value(reduceMotion ? 0 : 8)).current;
  const entered = useRef(false);

  useEffect(() => {
    if (entered.current) return;
    entered.current = true;

    if (reduceMotion) return;

    Animated.parallel([
      Animated.spring(scale, {
        toValue: 1,
        useNativeDriver: true,
        speed: MotionSprings.pop.speed,
        bounciness: MotionSprings.pop.bounciness,
      }),
      Animated.spring(translateY, {
        toValue: 0,
        useNativeDriver: true,
        speed: MotionSprings.pop.speed,
        bounciness: MotionSprings.pop.bounciness,
      }),
      Animated.timing(opacity, {
        toValue: 1,
        duration: getDuration(80, reduceMotion),
        useNativeDriver: true,
      }),
    ]).start();
  }, [scale, translateY, opacity, reduceMotion]);

  const isSent = side === "sent";
  const isTransient = status === "sending";
  const isFailed = status === "failed";

  const bubbleContent = (
    <>
      <Text
        style={[
          styles.text,
          isSent ? styles.textSent : styles.textReceived,
          isTransient && styles.textSending,
        ]}
        selectable={!isTransient}
      >
        {text}
      </Text>
      {(timestamp || status) ? (
        <View style={styles.meta}>
          {timestamp ? (
            <Text style={[styles.timestamp, isSent ? styles.timestampSent : styles.timestampReceived]}>
              {timestamp}
            </Text>
          ) : null}
          {isSent ? (
            <Text style={styles.statusIcon}>
              {status === "sending" ? "·" : status === "failed" ? "!" : "✓"}
            </Text>
          ) : null}
        </View>
      ) : null}
    </>
  );

  return (
    <Animated.View
      style={[
        styles.wrapper,
        isSent ? styles.wrapperSent : styles.wrapperReceived,
        { opacity, transform: [{ scale }, { translateY }] },
        style,
      ]}
      accessibilityRole="text"
    >
      {isSent ? (
        <LinearGradient
          colors={tokens.gradientSent}
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 1 }}
          style={[
            styles.bubble,
            styles.bubbleSent,
            isFailed && styles.bubbleFailed,
          ]}
        >
          {bubbleContent}
        </LinearGradient>
      ) : (
        <View style={[styles.bubble, styles.bubbleReceived]}>
          {bubbleContent}
        </View>
      )}
    </Animated.View>
  );
}

function createStyles(
  C: MatrixColors,
  tokens: SemanticTokens,
): ReturnType<typeof StyleSheet.create> {
  return StyleSheet.create({
    wrapper: {
      maxWidth: "80%",
    },
    wrapperSent: {
      alignSelf: "flex-end",
    },
    wrapperReceived: {
      alignSelf: "flex-start",
    },
    bubble: {
      borderRadius: R.lg,
      paddingHorizontal: rs(14),
      paddingVertical: rs(10),
      gap: rs(4),
    },
    bubbleSent: {
      borderBottomRightRadius: R.xs,
    },
    bubbleReceived: {
      backgroundColor: tokens.bubbleReceivedBg,
      borderWidth: 1,
      borderColor: tokens.bubbleReceivedBorder,
      borderBottomLeftRadius: R.xs,
    },
    bubbleFailed: {
      opacity: 0.65,
    },
    text: {
      fontSize: rf(15),
      lineHeight: rf(15) * 1.45,
      fontFamily: "PlusJakartaSans_400Regular",
    },
    textSent: {
      color: tokens.bubbleTextColor,
    },
    textReceived: {
      color: C.text1,
    },
    textSending: {
      opacity: 0.65,
    },
    meta: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "flex-end",
      gap: rs(4),
      marginTop: rs(2),
    },
    timestamp: {
      fontSize: rf(11),
      fontFamily: "PlusJakartaSans_400Regular",
      opacity: 0.75,
    },
    timestampSent: {
      color: tokens.bubbleTextColor,
    },
    timestampReceived: {
      color: C.text3,
    },
    statusIcon: {
      fontSize: rf(11),
      color: tokens.bubbleTextColor,
      opacity: 0.75,
      fontFamily: "PlusJakartaSans_400Regular",
    },
  });
}
