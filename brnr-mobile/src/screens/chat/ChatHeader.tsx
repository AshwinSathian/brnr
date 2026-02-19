import { MaterialIcons } from "@expo/vector-icons";
import React from "react";
import { Animated, Easing, StyleSheet, Text, View } from "react-native";
import { PressableScale } from "../../components/PressableScale";
import type { ConnectionStatus } from "../../state/session";
import {
  IconHitSlop,
  IconSizes,
  ICON_TOUCH_TARGET,
} from "../../styles/icons";
import { Copy } from "../../styles/microcopy";
import { S } from "../../styles/spacing";
import { fonts, type MatrixColors } from "../../styles/theme";
import { T } from "../../styles/typography";
import { useAppTheme } from "../../theme/AppThemeContext";

type Props = Readonly<{
  chatId: string;
  status: ConnectionStatus;
  onShare: () => void;
  onCopy: () => void;
  onPanic: () => void;
  onDisconnect: () => void;
  statusPulseKey?: number;
  reduceMotion?: boolean;
}>;

type HeaderStatus = "connected" | "connecting" | "offline" | "error";

function mapStatus(status: ConnectionStatus): HeaderStatus {
  if (status === "connected") return "connected";
  if (status === "connecting") return "connecting";
  if (status === "error") return "error";
  return "offline";
}

function statusLabel(status: HeaderStatus): string {
  if (status === "connected") return Copy.status.connected;
  if (status === "connecting") return `${Copy.status.connecting}…`;
  if (status === "error") return Copy.status.error;
  return "Offline";
}

export function ChatHeader(props: Props): React.ReactElement {
  const { colors: C } = useAppTheme();
  const styles = React.useMemo(() => createStyles(C), [C]);
  const headerStatus = React.useMemo(
    () => mapStatus(props.status),
    [props.status],
  );
  const statusContainerStyle = React.useMemo(() => {
    if (headerStatus === "connected") return styles.status_connected;
    if (headerStatus === "connecting") return styles.status_connecting;
    if (headerStatus === "error") return styles.status_error;
    return styles.status_offline;
  }, [headerStatus, styles]);
  const statusDotStyle = React.useMemo(() => {
    if (headerStatus === "connected") return styles.statusDot_connected;
    if (headerStatus === "connecting") return styles.statusDot_connecting;
    if (headerStatus === "error") return styles.statusDot_error;
    return styles.statusDot_offline;
  }, [headerStatus, styles]);
  const pulseScale = React.useRef(new Animated.Value(1)).current;
  const pulseOpacity = React.useRef(new Animated.Value(0)).current;
  const hasMountedRef = React.useRef(false);
  const statusPulseKey = props.statusPulseKey ?? 0;
  const reduceMotion = props.reduceMotion ?? false;

  React.useEffect(() => {
    if (!hasMountedRef.current) {
      hasMountedRef.current = true;
      return;
    }
    if (reduceMotion) return;

    pulseScale.stopAnimation();
    pulseOpacity.stopAnimation();
    pulseScale.setValue(1);
    pulseOpacity.setValue(0.32);
    Animated.parallel([
      Animated.timing(pulseScale, {
        toValue: 1.12,
        duration: 210,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true,
      }),
      Animated.timing(pulseOpacity, {
        toValue: 0,
        duration: 210,
        easing: Easing.out(Easing.quad),
        useNativeDriver: true,
      }),
    ]).start();
  }, [pulseOpacity, pulseScale, reduceMotion, statusPulseKey]);

  return (
    <View style={styles.header}>
      <View style={styles.headerLeft}>
        <View style={styles.titleRow}>
          <Text style={styles.h1}>BRNR</Text>
          <View style={styles.statusPulseWrap}>
            <Animated.View
              pointerEvents="none"
              style={[
                styles.statusPulseRing,
                { opacity: pulseOpacity, transform: [{ scale: pulseScale }] },
              ]}
            />
            <View style={[styles.statusPill, statusContainerStyle]}>
              <View style={[styles.statusDot, statusDotStyle]} />
              <Text style={styles.statusText}>{statusLabel(headerStatus)}</Text>
            </View>
          </View>
        </View>
      </View>

      <View style={styles.headerActions}>
        <PressableScale
          accessibilityRole="button"
          accessibilityLabel="Share chat ID"
          accessibilityHint="Double tap to share. Long press to copy."
          onPress={props.onShare}
          onLongPress={props.onCopy}
          hitSlop={IconHitSlop.comfortable}
          style={styles.headerActionBtn}
        >
          <MaterialIcons name="share" size={IconSizes.md} style={styles.shareText} />
        </PressableScale>

        <PressableScale
          accessibilityRole="button"
          accessibilityLabel="Copy chat ID"
          accessibilityHint="Copies this chat ID to your clipboard."
          onPress={props.onCopy}
          hitSlop={IconHitSlop.comfortable}
          style={styles.headerActionBtn}
        >
          <MaterialIcons name="content-copy" size={IconSizes.md} style={styles.shareText} />
        </PressableScale>

        <PressableScale
          accessibilityRole="button"
          accessibilityLabel="Panic wipe chat"
          accessibilityHint="Destructive action. Opens a confirmation before wiping this chat."
          onPress={props.onPanic}
          hitSlop={IconHitSlop.comfortable}
          style={[styles.headerActionBtn, styles.panicBtn]}
        >
          <MaterialIcons
            name="warning-amber"
            size={IconSizes.md}
            style={styles.panicText}
          />
          <Text style={styles.panicLabel}>Panic</Text>
        </PressableScale>

        <PressableScale
          accessibilityRole="button"
          accessibilityLabel="Disconnect from chat"
          accessibilityHint="Opens a confirmation before disconnecting."
          onPress={props.onDisconnect}
          hitSlop={IconHitSlop.comfortable}
          style={styles.headerActionBtn}
        >
          <MaterialIcons name="logout" size={IconSizes.md} style={styles.discText} />
        </PressableScale>
      </View>
    </View>
  );
}

function createStyles(C: MatrixColors): ReturnType<typeof StyleSheet.create> {
  return StyleSheet.create({
    header: {
      paddingHorizontal: S.S3,
      paddingTop: S.S2,
      paddingBottom: S.S3,
      borderBottomWidth: 1,
      borderBottomColor: C.border,
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      gap: S.S2,
      backgroundColor: C.bg,
      fontFamily: fonts.regular,
    },
    headerLeft: {
      flex: 1,
      minWidth: 0,
      gap: S.S1,
    },
    titleRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: S.S2,
      minWidth: 0,
    },
    statusPulseWrap: {
      position: "relative",
      borderRadius: 999,
      overflow: "visible",
    },
    statusPulseRing: {
      position: "absolute",
      top: -2,
      right: -2,
      bottom: -2,
      left: -2,
      borderRadius: 999,
      borderWidth: 1,
      borderColor: C.fg,
    },
    statusPill: {
      flexDirection: "row",
      alignItems: "center",
      gap: S.S1,
      borderRadius: 999,
      borderWidth: 1,
      paddingHorizontal: S.S2,
      paddingVertical: 5,
      minHeight: 24,
    },
    statusText: {
      ...T.labelCaps(C),
      fontSize: 11,
      letterSpacing: 0.6,
    },
    statusDot: {
      width: 7,
      height: 7,
      borderRadius: 999,
    },
    status_connected: {
      borderColor: C.border,
      backgroundColor: C.panel,
    },
    status_connecting: {
      borderColor: C.border,
      backgroundColor: C.panel,
    },
    status_offline: {
      borderColor: C.olive,
      backgroundColor: C.panel2,
    },
    status_error: {
      borderColor: C.danger,
      backgroundColor: C.panel2,
    },
    statusDot_connected: { backgroundColor: C.fg },
    statusDot_connecting: { backgroundColor: C.fg },
    statusDot_offline: { backgroundColor: C.olive },
    statusDot_error: { backgroundColor: C.danger },
    chatIdBtn: {
      minHeight: 44,
      borderRadius: 12,
      borderWidth: 1,
      borderColor: C.border,
      backgroundColor: C.panel,
      paddingHorizontal: S.S2,
      paddingVertical: S.S1,
      alignItems: "center",
      gap: S.S1,
      flexDirection: "row",
      maxWidth: "100%",
    },
    chatIdIcon: { color: C.muted },
    chatIdValue: {
      ...T.metaStrong(C),
      color: C.fg,
      flexShrink: 1,
      textTransform: "uppercase",
    },
    chatIdHint: {
      ...T.meta(C),
      fontSize: 11,
      color: C.muted,
    },
    headerActions: {
      flexDirection: "row",
      alignItems: "center",
      gap: S.S1,
      marginLeft: S.S1,
      paddingTop: 2,
    },
    headerActionBtn: {
      minWidth: ICON_TOUCH_TARGET,
      height: ICON_TOUCH_TARGET,
      borderRadius: 999,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: C.bg,
      borderWidth: 1,
      borderColor: C.border,
    },
    shareText: { color: C.fg, fontWeight: "900" },
    panicBtn: {
      backgroundColor: C.panel2,
      paddingHorizontal: S.S2,
      flexDirection: "row",
      gap: S.S1,
    },
    panicLabel: { ...T.labelCaps(C), color: C.danger, fontSize: 11 },
    panicText: { fontWeight: "900", color: C.danger },
    discText: { color: C.fg, fontWeight: "900" },
    h1: {
      ...T.labelCaps(C),
      fontSize: 16,
      fontWeight: "600",
      color: C.fg,
      letterSpacing: 2,
    },
  });
}
