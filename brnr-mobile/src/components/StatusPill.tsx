import React, { useEffect, useMemo, useRef } from "react";
import { Animated, StyleSheet, Text, View } from "react-native";
import { fonts, type MatrixColors } from "../styles/theme";
import { useAppTheme } from "../theme/AppThemeContext";

export type Status = "disconnected" | "connecting" | "connected" | "error";

type Props = Readonly<{
  status: Status;
}>;

export function StatusPill({ status }: Props): React.ReactElement {
  const { colors: C } = useAppTheme();
  const styles = useMemo(() => createStyles(C), [C]);
  const pulse = useRef(new Animated.Value(1)).current;

  useEffect(() => {
    if (status !== "connecting") {
      pulse.stopAnimation();
      pulse.setValue(1);
      return;
    }

    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(pulse, {
          toValue: 0.35,
          duration: 700,
          useNativeDriver: true,
        }),
        Animated.timing(pulse, {
          toValue: 1,
          duration: 700,
          useNativeDriver: true,
        }),
      ]),
    );

    loop.start();
    return () => loop.stop();
  }, [status, pulse]);

  const label = useMemo(() => {
    if (status === "connected") return "Connected";
    if (status === "connecting") return "Connecting";
    if (status === "error") return "Error";
    return "Disconnected";
  }, [status]);

  const pillStyle = useMemo(() => {
    switch (status) {
      case "connected":
        return styles.connected;
      case "connecting":
        return styles.connecting;
      case "error":
        return styles.error;
      default:
        return styles.disconnected;
    }
  }, [status, styles.connected, styles.connecting, styles.disconnected, styles.error]);

  const glowStyle = useMemo(() => {
    if (status === "connected") return styles.glowGreen;
    return null;
  }, [status, styles.glowGreen]);

  return (
    <View style={[styles.pill, pillStyle]}>
      {status === "connecting" ? (
        <Animated.View style={[styles.dot, { opacity: pulse }]} />
      ) : (
        <View style={styles.dot} />
      )}
      <Text style={styles.text}>{label}</Text>
      {glowStyle ? <View pointerEvents="none" style={glowStyle} /> : null}
    </View>
  );
}

function createStyles(C: MatrixColors): ReturnType<typeof StyleSheet.create> {
  return StyleSheet.create({
  pill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 999,
    borderWidth: 1,
    overflow: "hidden",
  },
  dot: {
    width: 7,
    height: 7,
    borderRadius: 999,
    backgroundColor: C.fg,
  },
  text: {
    fontSize: 11,
    fontWeight: "800",
    letterSpacing: 2,
    fontFamily: fonts.semibold,
    textTransform: "uppercase",
    color: C.fg,
  },

  connected: {
    backgroundColor: C.panel,
    borderColor: C.border,
  },
  glowGreen: {
    position: "absolute",
    right: -24,
    top: -24,
    width: 80,
    height: 80,
    borderRadius: 999,
    backgroundColor: C.fg,
    opacity: 0.12,
  },

  connecting: {
    backgroundColor: C.panel,
    borderColor: C.border,
  },

  disconnected: {
    backgroundColor: C.panel2,
    borderColor: C.olive,
    opacity: 0.9,
  },

  error: {
    backgroundColor: C.panel2,
    borderColor: C.danger,
  },
  });
}
