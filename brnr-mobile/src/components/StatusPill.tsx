import React, { useEffect, useMemo, useRef } from "react";
import { Animated, StyleSheet, Text, View } from "react-native";
import { useReduceMotion } from "../hooks/useReduceMotion";
import { Copy } from "../styles/microcopy";
import { rf, rs } from "../styles/scale";
import { R, type MatrixColors } from "../styles/theme";
import { T } from "../styles/typography";
import { useAppTheme } from "../theme/AppThemeContext";

export type Status = "disconnected" | "connecting" | "connected" | "error";

type Props = Readonly<{
  status: Status;
}>;

export function StatusPill({ status }: Props): React.ReactElement {
  const { colors: C, tokens } = useAppTheme();
  const { reduceMotion } = useReduceMotion();
  const styles = useMemo(() => createStyles(C), [C]);
  const pulse = useRef(new Animated.Value(1)).current;

  useEffect(() => {
    if (status !== "connecting" || reduceMotion) {
      pulse.stopAnimation();
      pulse.setValue(1);
      return;
    }

    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(pulse, { toValue: 0.3, duration: 700, useNativeDriver: true }),
        Animated.timing(pulse, { toValue: 1, duration: 700, useNativeDriver: true }),
      ]),
    );

    loop.start();
    return () => loop.stop();
  }, [status, pulse, reduceMotion]);

  const label = useMemo(() => {
    if (status === "connected") return Copy.components.statusPill.connected;
    if (status === "connecting") return Copy.components.statusPill.connecting;
    if (status === "error") return Copy.components.statusPill.error;
    return Copy.components.statusPill.disconnected;
  }, [status]);

  const pillStyle = useMemo(() => {
    switch (status) {
      case "connected": return styles.connected;
      case "connecting": return styles.connecting;
      case "error": return styles.error;
      default: return styles.disconnected;
    }
  }, [status, styles]);

  const dotColor = useMemo(() => {
    if (status === "connected") return C.success;
    if (status === "error") return C.danger;
    return C.muted;
  }, [status, C]);

  return (
    <View style={[styles.pill, pillStyle]}>
      {status === "connecting" ? (
        <Animated.View style={[styles.dot, { backgroundColor: dotColor, opacity: pulse }]} />
      ) : (
        <View style={[styles.dot, { backgroundColor: dotColor }]} />
      )}
      <Text style={[styles.text, status === "connected" ? { color: C.textPrimary } : null]}>
        {label}
      </Text>
    </View>
  );
}

function createStyles(C: MatrixColors): ReturnType<typeof StyleSheet.create> {
  return StyleSheet.create({
    pill: {
      flexDirection: "row",
      alignItems: "center",
      gap: rs(6),
      paddingHorizontal: rs(10),
      paddingVertical: rs(6),
      borderRadius: R.pill,
      borderWidth: 1,
      overflow: "hidden",
    },
    dot: {
      width: rs(7),
      height: rs(7),
      borderRadius: R.pill,
    },
    text: {
      ...T.labelCaps(C),
      fontSize: rf(11),
      letterSpacing: 0.6,
      color: C.muted,
    },
    connected: {
      backgroundColor: C.panel,
      borderColor: C.border,
    },
    connecting: {
      backgroundColor: C.panel,
      borderColor: C.border,
    },
    disconnected: {
      backgroundColor: C.panel2,
      borderColor: C.border,
      opacity: 0.85,
    },
    error: {
      backgroundColor: C.panel2,
      borderColor: C.danger,
    },
  });
}
