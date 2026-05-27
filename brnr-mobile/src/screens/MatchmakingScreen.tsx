import { MaterialIcons } from "@expo/vector-icons";
import { LinearGradient } from "expo-linear-gradient";
import React from "react";
import { Animated, Easing, StyleSheet, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { AmbientBackground } from "../components/ambient/AmbientBackground";
import { GradientButton } from "../components/GradientButton";
import { PressableScale } from "../components/PressableScale";
import { TypingIndicator } from "../components/TypingIndicator";
import { useReduceMotion } from "../hooks/useReduceMotion";
import type { MatchmakingStatus } from "../state/session";
import { Copy } from "../styles/microcopy";
import { getDuration } from "../styles/motion";
import { rf, rs } from "../styles/scale";
import { SR } from "../styles/spacing";
import { fonts, R, type MatrixColors } from "../styles/theme";
import type { SemanticTokens } from "../styles/tokens";
import { T } from "../styles/typography";
import { useAppTheme } from "../theme/AppThemeContext";

type Props = Readonly<{
  matchmakingStatus: MatchmakingStatus;
  matchmakingError: string | null;
  onCancel: () => void;
  onRetry: () => void;
}>;

export function MatchmakingScreen(props: Props): React.ReactElement {
  const { colors: C, tokens } = useAppTheme();
  const { reduceMotion } = useReduceMotion();
  const styles = React.useMemo(() => createStyles(C, tokens), [C, tokens]);

  const ring1 = React.useRef(new Animated.Value(0)).current;
  const ring2 = React.useRef(new Animated.Value(0)).current;
  const ring3 = React.useRef(new Animated.Value(0)).current;

  const isQueued = props.matchmakingStatus === "queued";

  React.useEffect(() => {
    if (!isQueued || reduceMotion) {
      ring1.setValue(0);
      ring2.setValue(0);
      ring3.setValue(0);
      return;
    }

    function makeLoop(
      value: Animated.Value,
      delay: number,
    ): Animated.CompositeAnimation {
      return Animated.loop(
        Animated.sequence([
          Animated.delay(delay),
          Animated.timing(value, {
            toValue: 1,
            duration: getDuration(1800, reduceMotion),
            easing: Easing.out(Easing.ease),
            useNativeDriver: true,
          }),
          Animated.timing(value, {
            toValue: 0,
            duration: getDuration(300, reduceMotion),
            easing: Easing.in(Easing.ease),
            useNativeDriver: true,
          }),
        ]),
      );
    }

    const a1 = makeLoop(ring1, 0);
    const a2 = makeLoop(ring2, 500);
    const a3 = makeLoop(ring3, 1000);
    a1.start();
    a2.start();
    a3.start();

    return () => {
      a1.stop();
      a2.stop();
      a3.stop();
    };
  }, [ring1, ring2, ring3, reduceMotion, isQueued]);

  const isError = props.matchmakingStatus === "error";
  const isMatched = props.matchmakingStatus === "matched";

  const iconName = isError
    ? "error-outline"
    : isMatched
      ? "check-circle-outline"
      : "shuffle";

  return (
    <SafeAreaView style={styles.safe} edges={["top", "bottom"]}>
      <View style={styles.root}>
        <AmbientBackground />

        <View style={styles.center}>
          {/* Pulsing rings — only shown while searching */}
          {isQueued && !reduceMotion ? (
            <>
              <Animated.View
                style={[
                  styles.ring,
                  styles.ring3,
                  {
                    opacity: ring3.interpolate({
                      inputRange: [0, 0.3, 1],
                      outputRange: [0, 0.22, 0],
                    }),
                    transform: [
                      {
                        scale: ring3.interpolate({
                          inputRange: [0, 1],
                          outputRange: [0.7, 2.2],
                        }),
                      },
                    ],
                  },
                ]}
              />
              <Animated.View
                style={[
                  styles.ring,
                  styles.ring2,
                  {
                    opacity: ring2.interpolate({
                      inputRange: [0, 0.3, 1],
                      outputRange: [0, 0.35, 0],
                    }),
                    transform: [
                      {
                        scale: ring2.interpolate({
                          inputRange: [0, 1],
                          outputRange: [0.7, 1.75],
                        }),
                      },
                    ],
                  },
                ]}
              />
              <Animated.View
                style={[
                  styles.ring,
                  styles.ring1,
                  {
                    opacity: ring1.interpolate({
                      inputRange: [0, 0.3, 1],
                      outputRange: [0, 0.55, 0],
                    }),
                    transform: [
                      {
                        scale: ring1.interpolate({
                          inputRange: [0, 1],
                          outputRange: [0.8, 1.4],
                        }),
                      },
                    ],
                  },
                ]}
              />
            </>
          ) : null}

          {isError ? (
            <View style={[styles.core, styles.coreError]}>
              <MaterialIcons name={iconName} size={rs(28)} color="#FFFFFF" />
            </View>
          ) : isMatched ? (
            <View style={[styles.core, styles.coreMatched]}>
              <MaterialIcons name={iconName} size={rs(28)} color="#FFFFFF" />
            </View>
          ) : (
            <LinearGradient
              colors={tokens.gradientEmber}
              start={{ x: 0, y: 0 }}
              end={{ x: 1, y: 1 }}
              style={styles.core}
            >
              <MaterialIcons name={iconName} size={rs(28)} color="#FFFFFF" />
            </LinearGradient>
          )}
        </View>

        <View style={styles.textBlock}>
          {isError ? (
            <>
              <Text style={styles.title}>{Copy.randomChat.errorTitle}</Text>
              {props.matchmakingError ? (
                <Text style={styles.subtitle}>{props.matchmakingError}</Text>
              ) : null}
            </>
          ) : isMatched ? (
            <Text style={styles.title}>{Copy.randomChat.matched}</Text>
          ) : (
            <>
              <Text style={styles.title}>{Copy.randomChat.waitingTitle}</Text>
              <Text style={styles.subtitle}>
                {Copy.randomChat.waitingSubtitle}
              </Text>
              {!reduceMotion ? <TypingIndicator /> : null}
            </>
          )}
        </View>

        <View style={styles.actions}>
          {isError ? (
            <>
              <GradientButton
                label={Copy.randomChat.errorRetry}
                onPress={props.onRetry}
              />
              <PressableScale
                accessibilityRole="button"
                onPress={props.onCancel}
                haptic="light"
                style={styles.cancelBtn}
              >
                <Text style={styles.cancelBtnText}>{Copy.actions.back}</Text>
              </PressableScale>
            </>
          ) : !isMatched ? (
            <PressableScale
              accessibilityRole="button"
              onPress={props.onCancel}
              haptic="light"
              style={styles.cancelBtn}
            >
              <Text style={styles.cancelBtnText}>
                {Copy.randomChat.cancelButton}
              </Text>
            </PressableScale>
          ) : null}
        </View>
      </View>
    </SafeAreaView>
  );
}

function createStyles(
  C: MatrixColors,
  tokens: SemanticTokens,
): ReturnType<typeof StyleSheet.create> {
  const RING_BASE = rs(120);
  return StyleSheet.create({
    safe: { flex: 1, backgroundColor: C.bg },
    root: {
      flex: 1,
      backgroundColor: C.bg,
      alignItems: "center",
      justifyContent: "center",
      paddingHorizontal: SR.S4,
    },
    center: {
      alignItems: "center",
      justifyContent: "center",
      marginBottom: SR.S6,
    },
    ring: {
      position: "absolute",
      borderRadius: RING_BASE,
      backgroundColor: C.ember,
    },
    ring1: { width: RING_BASE, height: RING_BASE },
    ring2: {
      width: RING_BASE * 1.4,
      height: RING_BASE * 1.4,
      borderRadius: RING_BASE * 0.7,
    },
    ring3: {
      width: RING_BASE * 1.8,
      height: RING_BASE * 1.8,
      borderRadius: RING_BASE * 0.9,
    },
    core: {
      width: rs(72),
      height: rs(72),
      borderRadius: rs(36),
      alignItems: "center",
      justifyContent: "center",
      shadowColor: C.ember,
      shadowOpacity: 0.45,
      shadowRadius: 28,
      shadowOffset: { width: 0, height: 8 },
      elevation: 8,
    },
    coreError: {
      backgroundColor: C.danger,
      shadowColor: C.danger,
    },
    coreMatched: {
      backgroundColor: C.success,
      shadowColor: C.success,
    },
    textBlock: {
      alignItems: "center",
      marginBottom: SR.S6,
      paddingHorizontal: SR.S4,
      gap: rs(8),
    },
    title: {
      ...T.h2(C),
      textAlign: "center",
    },
    subtitle: {
      ...T.body(C),
      color: C.text3,
      textAlign: "center",
    },
    actions: {
      width: "100%",
      gap: SR.S2,
    },
    cancelBtn: {
      minHeight: rs(52),
      backgroundColor: tokens.surfaceRaised,
      borderWidth: 1,
      borderColor: tokens.dividerSubtle,
      borderRadius: R.md,
      alignItems: "center",
      justifyContent: "center",
    },
    cancelBtnText: {
      ...T.button(C),
      color: C.muted,
      fontFamily: fonts.medium,
      includeFontPadding: false,
    },
  });
}
