import React, { useEffect, useMemo, useRef } from "react";
import { Animated, StyleSheet, Text } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { rs } from "../styles/scale";
import { SR } from "../styles/spacing";
import { R, type MatrixColors } from "../styles/theme";
import { T } from "../styles/typography";
import { useAppTheme } from "../theme/AppThemeContext";

export type ToastKind = "info" | "success" | "warning" | "error";

export type ToastState = Readonly<{
  message: string;
  kind?: ToastKind;
}>;

type Props = Readonly<{
  toast: ToastState | null;
  position?: "top" | "bottom";
  onHidden?: () => void;
  topOffset?: number;
  // default: 1800
  durationMs?: number;
}>;

export function Toast(props: Props): React.ReactElement | null {
  const { colors: C } = useAppTheme();
  const styles = useMemo(() => createStyles(C), [C]);
  const {
    toast,
    durationMs = 1800,
    position = "top",
    onHidden,
    topOffset = 0,
  } = props;

  const visible = Boolean(toast && toast.message);

  const y = useRef(new Animated.Value(position === "top" ? -rs(10) : rs(10))).current;
  const opacity = useRef(new Animated.Value(0)).current;
  const hideTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const bg = useMemo(() => {
    const kind = toast?.kind ?? "info";
    if (kind === "success") return C.panel;
    if (kind === "warning") return "#0C1007";
    if (kind === "error") return "#120606";
    return C.panel;
  }, [C.panel, toast?.kind]);

  const border = useMemo(() => {
    const kind = toast?.kind ?? "info";
    if (kind === "success") return C.border;
    if (kind === "warning") return C.fg;
    if (kind === "error") return C.danger;
    return C.border;
  }, [C.border, C.danger, C.fg, toast?.kind]);

  useEffect(() => {
    if (!visible) return;

    if (hideTimer.current) clearTimeout(hideTimer.current);

    // reset
    y.setValue(position === "top" ? -rs(10) : rs(10));
    opacity.setValue(0);

    Animated.parallel([
      Animated.timing(opacity, {
        toValue: 1,
        duration: 140,
        useNativeDriver: true,
      }),
      Animated.timing(y, {
        toValue: 0,
        duration: 140,
        useNativeDriver: true,
      }),
    ]).start();

    hideTimer.current = setTimeout(() => {
      Animated.parallel([
        Animated.timing(opacity, {
          toValue: 0,
          duration: 160,
          useNativeDriver: true,
        }),
        Animated.timing(y, {
          toValue: position === "top" ? -rs(10) : rs(10),
          duration: 160,
          useNativeDriver: true,
        }),
      ]).start(({ finished }) => {
        if (finished) onHidden?.();
      });
    }, durationMs);

    return () => {
      if (hideTimer.current) clearTimeout(hideTimer.current);
    };
  }, [visible, durationMs, onHidden, opacity, position, y]);

  if (!visible || !toast) return null;

  return (
    <SafeAreaView
      pointerEvents="none"
      style={[
        styles.safe,
        position === "top" ? styles.top : styles.bottom,
        position === "top" && topOffset > 0 ? { top: topOffset } : null,
      ]}
    >
      <Animated.View
        style={[
          styles.toast,
          { backgroundColor: bg, borderColor: border },
          { opacity, transform: [{ translateY: y }] },
        ]}
      >
        <Text style={styles.text} numberOfLines={2}>
          {toast.message}
        </Text>
      </Animated.View>
    </SafeAreaView>
  );
}

function createStyles(C: MatrixColors): ReturnType<typeof StyleSheet.create> {
  return StyleSheet.create({
    safe: {
      position: "absolute",
      left: 0,
      right: 0,
      zIndex: 50,
      paddingHorizontal: SR.S3,
    },
    top: { top: 0 },
    bottom: { bottom: 0 },

    toast: {
      alignSelf: "center",
      borderWidth: 1,
      borderRadius: R.pill,
      paddingHorizontal: SR.S3,
      paddingVertical: rs(10),
      maxWidth: "96%",
    },
    text: {
      ...T.bodyStrong(C),
      color: C.textPrimary,
      fontWeight: "800",
    },
  });
}
