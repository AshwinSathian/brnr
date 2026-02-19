import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  Animated,
  Modal,
  Pressable,
  StyleSheet,
  Text,
  View,
  type StyleProp,
  type ViewStyle,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useReduceMotion } from "../hooks/useReduceMotion";
import { ICON_TOUCH_TARGET } from "../styles/icons";
import { getDuration, MotionDurations } from "../styles/motion";
import { fonts, type MatrixColors } from "../styles/theme";
import { useAppTheme } from "../theme/AppThemeContext";
import { PressableScale } from "./PressableScale";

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
      style?: StyleProp<ViewStyle>;
      hitSlop?: number;
      accessibilityRole?: "button";
    }>
  >,
): React.ReactElement {
  const { onPress, disabled, style, children, hitSlop = 8 } = props;

  return (
    <PressableScale
      accessibilityRole="button"
      onPress={onPress}
      disabled={disabled}
      hitSlop={hitSlop}
      pressedScale={0.98}
      disabledOpacity={0.55}
      style={style}
    >
      {children}
    </PressableScale>
  );
}

export function ConfirmSheet(props: Props): React.ReactElement {
  const { colors: C } = useAppTheme();
  const { reduceMotion } = useReduceMotion();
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
          duration: getDuration(MotionDurations.fast, reduceMotion),
          useNativeDriver: true,
        }),
        Animated.timing(translateY, {
          toValue: 0,
          duration: getDuration(MotionDurations.standard, reduceMotion),
          useNativeDriver: true,
        }),
      ]).start();
      return;
    }

    Animated.parallel([
      Animated.timing(opacity, {
        toValue: 0,
        duration: getDuration(MotionDurations.fast, reduceMotion),
        useNativeDriver: true,
      }),
      Animated.timing(translateY, {
        toValue: 18,
        duration: getDuration(MotionDurations.fast, reduceMotion),
        useNativeDriver: true,
      }),
    ]).start(({ finished }) => {
      if (finished) setMounted(false);
    });
  }, [mounted, opacity, reduceMotion, translateY, visible]);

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
    },
    message: {
      marginTop: 8,
      fontSize: 14,
      color: C.fg,
      lineHeight: 16,
      fontFamily: fonts.regular,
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
      minHeight: ICON_TOUCH_TARGET,
      borderRadius: 12,
      alignItems: "center",
      justifyContent: "center",
      paddingTop: 1,
      paddingBottom: 1,
      paddingHorizontal: 10,
      borderWidth: 0,
    },
    btnCancel: {
      borderWidth: 0,
    },
    btnConfirm: {
      borderWidth: 0,
    },
    btnCancelText: {
      color: C.fg,
      fontFamily: fonts.bold,
      fontWeight: "normal",
      fontSize: 14,
      lineHeight: 18,
      letterSpacing: 0.2,
      includeFontPadding: false,
    },
    btnConfirmText: {
      color: C.fg,
      fontFamily: fonts.bold,
      fontWeight: "normal",
      fontSize: 14,
      lineHeight: 18,
      letterSpacing: 0.2,
      includeFontPadding: false,
    },
    btnDanger: {
      borderWidth: 0,
    },
    btnDangerText: {
      color: C.danger,
      letterSpacing: 0.2,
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
