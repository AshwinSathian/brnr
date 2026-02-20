import React, { useEffect, useMemo, useRef, useState } from "react";
import {
    Animated,
    Modal,
    Pressable,
    StyleSheet,
    Text,
    View,
    type StyleProp,
    type ViewStyle
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useReduceMotion } from "../hooks/useReduceMotion";
import { A11Y } from "../styles/accessibility";
import { ICON_TOUCH_TARGET } from "../styles/icons";
import { Copy } from "../styles/microcopy";
import { getDuration, MotionDurations } from "../styles/motion";
import { rf, rlh, rs } from "../styles/scale";
import { SR } from "../styles/spacing";
import { type MatrixColors } from "../styles/theme";
import { T } from "../styles/typography";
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
    confirmText = Copy.components.confirmSheetConfirm,
    cancelText = Copy.components.confirmSheetCancel,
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
              paddingTop: rs(10) + Math.max(insets.top, rs(10)),
              paddingRight: rs(14) + Math.max(insets.right, rs(10)),
              paddingBottom: rs(10) + Math.max(insets.bottom, rs(10)),
              paddingLeft: rs(14) + Math.max(insets.left, rs(10)),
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
      borderRadius: rs(22),
      borderWidth: 1,
      borderColor: C.border,
      backgroundColor: C.panel,
      paddingTop: SR.S5,
      shadowColor: "#000",
      shadowOpacity: 0.4,
      shadowRadius: 16,
      shadowOffset: { width: 0, height: 8 },
      elevation: 12,
    },
    title: {
      ...T.h3(C),
      paddingHorizontal: SR.S5,
      fontSize: rf(18),
      lineHeight: rlh(18, 24),
      color: C.fg,
      textAlign: "center",
    },
    message: {
      ...T.body(C),
      marginTop: SR.S3,
      marginBottom: SR.S4,
      paddingHorizontal: SR.S5,
      fontSize: rf(15),
      lineHeight: rlh(15, 23),
      color: C.muted,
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
      paddingHorizontal: SR.S3,
    },
    btnSlot: {
      width: "50%",
    },
    btnCancelText: {
      ...T.bodyStrong(C),
      color: C.fg,
      fontSize: rf(16),
      lineHeight: rlh(16, 20),
      letterSpacing: 0.2,
      includeFontPadding: false,
      textAlign: "center",
    },
    btnConfirmText: {
      ...T.bodyStrong(C),
      color: C.fg,
      fontSize: rf(16),
      lineHeight: rlh(16, 20),
      letterSpacing: 0.2,
      includeFontPadding: false,
      textAlign: "center",
    },
    rowDivider: {
      position: "absolute",
      left: "50%",
      width: 1,
      top: rs(14),
      bottom: rs(14),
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
