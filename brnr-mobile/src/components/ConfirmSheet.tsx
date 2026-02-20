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
import { A11Y } from "../styles/accessibility";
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
  confirmAccessibilityLabel?: string;
  confirmAccessibilityHint?: string;
  cancelAccessibilityLabel?: string;
  cancelAccessibilityHint?: string;
}>;

function ScaleButton(
  props: React.PropsWithChildren<
    Readonly<{
      onPress?: () => void;
      disabled?: boolean;
      slotStyle?: StyleProp<ViewStyle>;
      pressableStyle?: StyleProp<ViewStyle>;
      hitSlop?: number;
      accessibilityRole?: "button";
      accessibilityLabel?: string;
      accessibilityHint?: string;
    }>
  >,
): React.ReactElement {
  const {
    onPress,
    disabled,
    slotStyle,
    pressableStyle,
    children,
    hitSlop = 8,
    accessibilityRole = "button",
    accessibilityLabel,
    accessibilityHint,
  } = props;

  return (
    <View style={slotStyle}>
      <PressableScale
        accessibilityRole={accessibilityRole}
        accessibilityLabel={accessibilityLabel}
        accessibilityHint={accessibilityHint}
        onPress={onPress}
        disabled={disabled}
        hitSlop={hitSlop}
        pressedScale={0.98}
        disabledOpacity={0.55}
        style={pressableStyle}
      >
        {children}
      </PressableScale>
    </View>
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
    confirmAccessibilityLabel,
    confirmAccessibilityHint,
    cancelAccessibilityLabel,
    cancelAccessibilityHint,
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
            styles.dialogWrap,
            sheetStyle,
            {
              paddingTop: 10 + Math.max(insets.top, 10),
              paddingRight: 14 + Math.max(insets.right, 10),
              paddingBottom: 10 + Math.max(insets.bottom, 10),
              paddingLeft: 14 + Math.max(insets.left, 10),
            },
          ]}
        >
          <View style={styles.sheet}>
            <Text style={styles.title}>{title}</Text>
            {message ? <Text style={styles.message}>{message}</Text> : null}

            <View style={styles.row}>
              <ScaleButton
                onPress={onCancel}
                disabled={disabled}
                slotStyle={styles.btnSlot}
                pressableStyle={[styles.btn, disabled ? styles.dim : null]}
                hitSlop={8}
                accessibilityRole="button"
                accessibilityLabel={cancelAccessibilityLabel ?? cancelText}
                accessibilityHint={
                  cancelAccessibilityHint ??
                  (danger ? A11Y.hints.destructiveCancel : undefined)
                }
              >
                <Text style={styles.btnCancelText} numberOfLines={1}>
                  {cancelText}
                </Text>
              </ScaleButton>

              <View style={styles.rowDivider} />

              <ScaleButton
                onPress={() => void onConfirm()}
                disabled={disabled}
                slotStyle={styles.btnSlot}
                pressableStyle={[styles.btn, disabled ? styles.dim : null]}
                hitSlop={8}
                accessibilityRole="button"
                accessibilityLabel={confirmAccessibilityLabel ?? confirmText}
                accessibilityHint={
                  confirmAccessibilityHint ??
                  (danger ? A11Y.hints.destructiveConfirm : undefined)
                }
              >
                <Text
                  style={[
                    styles.btnConfirmText,
                    danger ? styles.btnDangerText : null,
                  ]}
                  numberOfLines={1}
                >
                  {confirmText}
                </Text>
              </ScaleButton>
            </View>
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
      backgroundColor: C.overlay,
    },
    dialogWrap: {
      flex: 1,
      justifyContent: "flex-end",
    },
    sheet: {
      borderRadius: 22,
      borderWidth: 1,
      borderColor: C.border,
      backgroundColor: C.panel,
      paddingTop: 20,
      shadowColor: "#000",
      shadowOpacity: 0.4,
      shadowRadius: 16,
      shadowOffset: { width: 0, height: 8 },
      elevation: 12,
    },
    title: {
      paddingHorizontal: 20,
      fontSize: 18,
      lineHeight: 24,
      color: C.fg,
      fontWeight: "normal",
      fontFamily: fonts.bold,
      textAlign: "center",
    },
    message: {
      marginTop: 12,
      marginBottom: 16,
      paddingHorizontal: 20,
      fontSize: 15,
      lineHeight: 23,
      color: C.muted,
      fontFamily: fonts.regular,
      textAlign: "left",
    },
    row: {
      borderTopWidth: 1,
      borderTopColor: C.border,
      flexDirection: "row",
      justifyContent: "space-between",
      alignItems: "stretch",
      position: "relative",
    },
    btn: {
      width: "100%",
      minHeight: ICON_TOUCH_TARGET,
      alignItems: "center",
      justifyContent: "center",
      paddingHorizontal: 12,
    },
    btnSlot: {
      width: "50%",
    },
    btnCancelText: {
      color: C.fg,
      fontFamily: fonts.semibold,
      fontWeight: "normal",
      fontSize: 16,
      lineHeight: 20,
      letterSpacing: 0.2,
      includeFontPadding: false,
      textAlign: "center",
    },
    btnConfirmText: {
      color: C.fg,
      fontFamily: fonts.semibold,
      fontWeight: "normal",
      fontSize: 16,
      lineHeight: 20,
      letterSpacing: 0.2,
      includeFontPadding: false,
      textAlign: "center",
    },
    rowDivider: {
      position: "absolute",
      left: "50%",
      width: 1,
      top: 14,
      bottom: 14,
      backgroundColor: C.border,
    },
    btnDangerText: {
      color: C.danger,
      letterSpacing: 0.2,
      includeFontPadding: false,
    },
    dim: {
      opacity: 0.55,
    },
  });
}
