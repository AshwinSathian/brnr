import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  Animated,
  Modal,
  Pressable,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { fonts, type MatrixColors } from "../styles/theme";
import { useAppTheme } from "../theme/AppThemeContext";

type Props = Readonly<{
  visible: boolean;
  title: string;
  message?: string;
  confirmText?: string;
  cancelText?: string;
  danger?: boolean;
  disabled?: boolean;
  onConfirm: () => void | Promise<void>;
  onCancel: () => void;
}>;

function ScaleButton(
  props: React.PropsWithChildren<
    Readonly<{
      onPress?: () => void;
      disabled?: boolean;
      style?: any;
      hitSlop?: number;
      accessibilityRole?: "button";
    }>
  >,
): React.ReactElement {
  const { onPress, disabled, style, children, hitSlop = 8 } = props;
  const s = useRef(new Animated.Value(1)).current;

  return (
    <Pressable
      accessibilityRole="button"
      onPress={disabled ? undefined : onPress}
      hitSlop={hitSlop}
      onPressIn={() => {
        Animated.timing(s, {
          toValue: 0.98,
          duration: 80,
          useNativeDriver: true,
        }).start();
      }}
      onPressOut={() => {
        Animated.timing(s, {
          toValue: 1,
          duration: 80,
          useNativeDriver: true,
        }).start();
      }}
      style={({ pressed }) => [style, pressed ? { opacity: 0.92 } : null]}
    >
      <Animated.View style={{ transform: [{ scale: s }] }}>
        {children}
      </Animated.View>
    </Pressable>
  );
}

export function ConfirmSheet(props: Props): React.ReactElement {
  const { colors: C } = useAppTheme();
  const styles = useMemo(() => createStyles(C), [C]);
  const insets = useSafeAreaInsets();

  const {
    visible,
    title,
    message,
    confirmText = "Confirm",
    cancelText = "Cancel",
    danger = false,
    disabled = false,
    onConfirm,
    onCancel,
  } = props;

  const opacity = useRef(new Animated.Value(0)).current;
  const translateY = useRef(new Animated.Value(18)).current;

  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    if (visible) setMounted(true);
  }, [visible]);

  useEffect(() => {
    if (!mounted) return;

    if (visible) {
      Animated.parallel([
        Animated.timing(opacity, {
          toValue: 1,
          duration: 140,
          useNativeDriver: true,
        }),
        Animated.timing(translateY, {
          toValue: 0,
          duration: 160,
          useNativeDriver: true,
        }),
      ]).start();
      return;
    }

    Animated.parallel([
      Animated.timing(opacity, {
        toValue: 0,
        duration: 120,
        useNativeDriver: true,
      }),
      Animated.timing(translateY, {
        toValue: 18,
        duration: 120,
        useNativeDriver: true,
      }),
    ]).start(({ finished }) => {
      if (finished) setMounted(false);
    });
  }, [mounted, visible, opacity, translateY]);

  const sheetStyle = useMemo(
    () => ({
      transform: [{ translateY }],
      opacity,
    }),
    [opacity, translateY],
  );

  return (
    <Modal
      visible={mounted}
      transparent
      animationType="none"
      onRequestClose={onCancel}
    >
      <View style={styles.root}>
        <Pressable
          style={StyleSheet.absoluteFill}
          onPress={disabled ? undefined : onCancel}
        >
          <Animated.View style={[styles.backdrop, { opacity }]} />
        </Pressable>

        <Animated.View
          style={[
            styles.sheet,
            sheetStyle,
            { paddingBottom: 14 + Math.max(insets.bottom, 10) },
          ]}
        >
          <View style={styles.grabber} />

          <Text style={styles.title}>{title}</Text>
          {message ? <Text style={styles.message}>{message}</Text> : null}

          <View style={styles.row}>
            <ScaleButton
              onPress={onCancel}
              disabled={disabled}
              style={[
                styles.btn,
                styles.btnCancel,
                styles.btnInset,
                disabled ? styles.dim : null,
              ]}
              hitSlop={8}
            >
              <Text style={styles.btnCancelText}>{cancelText}</Text>
            </ScaleButton>

            <ScaleButton
              onPress={() => void onConfirm()}
              disabled={disabled}
              style={[
                styles.btn,
                danger ? styles.btnDanger : styles.btnConfirm,
                danger ? styles.btnInset : styles.btnElevated,
                disabled ? styles.dim : null,
              ]}
              hitSlop={8}
            >
              <Text
                style={[
                  styles.btnConfirmText,
                  danger ? styles.btnDangerText : null,
                ]}
              >
                {confirmText}
              </Text>
            </ScaleButton>
          </View>
        </Animated.View>
      </View>
    </Modal>
  );
}

function createStyles(C: MatrixColors): ReturnType<typeof StyleSheet.create> {
  return StyleSheet.create({
    root: {
      flex: 1,
      justifyContent: "flex-end",
      textTransform: "uppercase",
    },
    backdrop: {
      flex: 1,
      backgroundColor: "rgba(0,0,0,0.55)",
    },
    sheet: {
      borderTopLeftRadius: 18,
      borderTopRightRadius: 18,
      borderWidth: 1,
      borderColor: C.border,
      backgroundColor: C.panel2,
      paddingHorizontal: 14,
      paddingTop: 10,
      paddingBottom: 14,
      shadowColor: "#000",
      shadowOpacity: 0.35,
      shadowRadius: 18,
      shadowOffset: { width: 0, height: -6 },
      elevation: 10,
      textTransform: "uppercase",
    },
    grabber: {
      alignSelf: "center",
      width: 44,
      height: 4,
      borderRadius: 999,
      backgroundColor: C.border,
      marginBottom: 10,
    },
    title: {
      fontSize: 15,
      color: C.fg,
      fontWeight: "900",
      fontFamily: fonts.bold,
      textAlign: "center",
      textTransform: "uppercase",
    },
    message: {
      marginTop: 8,
      fontSize: 14,
      color: C.fg,
      lineHeight: 16,
      fontFamily: fonts.regular,
      textAlign: "center",
      textTransform: "uppercase",
    },
    row: {
      marginTop: 14,
      paddingTop: 14,
      borderTopWidth: 1,
      borderTopColor: C.border,
      flexDirection: "row",
      gap: 10,
    },
    btn: {
      flex: 1,
      minHeight: 46,
      borderRadius: 12,
      alignItems: "center",
      justifyContent: "center",
      paddingTop: 1,
      paddingBottom: 1,
      paddingHorizontal: 10,
    },
    btnCancel: {
      borderWidth: 0,
    },
    btnConfirm: {
      borderWidth: 1,
      borderColor: C.fg,
    },
    btnCancelText: {
      color: C.fg,
      fontFamily: fonts.bold,
      fontWeight: "normal",
      fontSize: 14,
      lineHeight: 18,
      letterSpacing: 0.2,
      textTransform: "uppercase",
      includeFontPadding: false,
    },
    btnConfirmText: {
      color: C.fg,
      fontFamily: fonts.bold,
      fontWeight: "normal",
      fontSize: 14,
      lineHeight: 18,
      letterSpacing: 0.2,
      textTransform: "uppercase",
      includeFontPadding: false,
    },
    btnDanger: {
      borderWidth: 1,
      borderColor: C.danger,
      backgroundColor: "rgba(180,35,24,0.08)",
    },
    btnDangerText: {
      color: C.danger,
      letterSpacing: 0.2,
      textTransform: "uppercase",
      includeFontPadding: false,
    },
    btnElevated: {
      shadowColor: "#000",
      shadowOpacity: 0.35,
      shadowRadius: 10,
      shadowOffset: { width: 0, height: 6 },
      elevation: 6,
    },
    btnInset: {
      shadowColor: "#000",
      shadowOpacity: 0.2,
      shadowRadius: 8,
      shadowOffset: { width: 0, height: 3 },
      elevation: 3,
    },
    dim: {
      opacity: 0.55,
    },
  });
}
