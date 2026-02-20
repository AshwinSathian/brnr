import { MaterialIcons } from "@expo/vector-icons";
import React from "react";
import { Animated, StyleSheet, Text, View } from "react-native";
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
import type { SemanticTokens } from "../../styles/tokens";
import { T } from "../../styles/typography";
import { useAppTheme } from "../../theme/AppThemeContext";

type Props = Readonly<{
  chatId: string;
  status: ConnectionStatus;
  onShare: () => void;
  onPanic: () => void;
  onDisconnect: () => void;
  statusPulseKey?: number;
  reduceMotion?: boolean;
  showE2eeV2Debug?: boolean;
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
  return Copy.status.disconnected;
}

export function ChatHeader(props: Props): React.ReactElement {
  const { colors: C, tokens } = useAppTheme();
  const styles = React.useMemo(() => createStyles(C, tokens), [C, tokens]);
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
  const connectingPulseOpacity = React.useRef(new Animated.Value(1)).current;
  const reduceMotion = props.reduceMotion ?? false;

  React.useEffect(() => {
    if (reduceMotion || headerStatus !== "connecting") {
      connectingPulseOpacity.stopAnimation();
      connectingPulseOpacity.setValue(1);
      return;
    }

    const animation = Animated.loop(
      Animated.sequence([
        Animated.timing(connectingPulseOpacity, {
          toValue: 0.55,
          duration: 520,
          useNativeDriver: true,
        }),
        Animated.timing(connectingPulseOpacity, {
          toValue: 1,
          duration: 520,
          useNativeDriver: true,
        }),
      ]),
    );

    animation.start();
    return () => {
      animation.stop();
      connectingPulseOpacity.stopAnimation();
      connectingPulseOpacity.setValue(1);
    };
  }, [connectingPulseOpacity, headerStatus, reduceMotion]);

  return (
    <View style={styles.header}>
      <View style={styles.headerLeft}>
        <View style={styles.titleRow}>
          <Text style={styles.h1}>BRNR</Text>
          <View style={styles.statusPulseWrap}>
            <View style={[styles.statusPill, statusContainerStyle]}>
              <Animated.View
                style={
                  headerStatus === "connecting"
                    ? { opacity: connectingPulseOpacity }
                    : styles.connectingDotStatic
                }
              >
                <View style={[styles.statusDot, statusDotStyle]} />
              </Animated.View>
              <Text style={styles.statusText} numberOfLines={1} ellipsizeMode="tail">
                {statusLabel(headerStatus)}
              </Text>
            </View>
          </View>
          {props.showE2eeV2Debug && __DEV__ ? (
            <View style={[styles.statusPill, styles.status_connected]}>
              <Text style={styles.statusText}>E2EE v2</Text>
            </View>
          ) : null}
        </View>
      </View>

      <View style={styles.headerActions}>
        <PressableScale
          accessibilityRole="button"
          accessibilityLabel="Share chat ID"
          accessibilityHint="Shares this chat ID."
          onPress={props.onShare}
          enableGlow
          glowStyle="soft"
          haptic="light"
          hitSlop={IconHitSlop.comfortable}
          style={styles.headerActionBtn}
        >
          <MaterialIcons name="share" size={IconSizes.md} style={styles.shareText} />
        </PressableScale>

        <PressableScale
          accessibilityRole="button"
          accessibilityLabel="Disconnect from chat"
          accessibilityHint="Opens a confirmation before disconnecting."
          onPress={props.onDisconnect}
          haptic="light"
          hitSlop={IconHitSlop.comfortable}
          style={styles.headerActionBtn}
        >
          <MaterialIcons name="logout" size={IconSizes.md} style={styles.discText} />
        </PressableScale>

        <PressableScale
          accessibilityRole="button"
          accessibilityLabel="Panic wipe chat"
          accessibilityHint="Destructive action. Opens a confirmation before wiping this chat."
          onPress={props.onPanic}
          haptic="medium"
          hitSlop={IconHitSlop.comfortable}
          style={[styles.headerActionBtn, styles.panicBtn]}
        >
          <MaterialIcons
            name="warning-amber"
            size={IconSizes.md}
            style={styles.panicText}
          />
        </PressableScale>
      </View>
    </View>
  );
}

function createStyles(
  C: MatrixColors,
  tokens: SemanticTokens,
): ReturnType<typeof StyleSheet.create> {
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
    statusPill: {
      flexDirection: "row",
      alignItems: "center",
      gap: S.S1,
      borderRadius: 999,
      borderWidth: 1,
      paddingHorizontal: S.S2,
      paddingVertical: 5,
      minHeight: 24,
      minWidth: 0,
      maxWidth: 108,
    },
    statusText: {
      ...T.labelCaps(C),
      fontSize: 11,
      letterSpacing: 0.6,
      flexShrink: 1,
      color: tokens.textMuted,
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
      borderColor: tokens.dividerSubtle,
      backgroundColor: tokens.warningSubtle,
    },
    status_error: {
      borderColor: tokens.dividerSubtle,
      backgroundColor: tokens.dangerSubtle,
    },
    statusDot_connected: { backgroundColor: C.fg },
    statusDot_connecting: { backgroundColor: C.fg },
    statusDot_offline: { backgroundColor: tokens.textMuted },
    statusDot_error: { backgroundColor: C.danger },
    connectingDotStatic: { opacity: 1 },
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
      flexShrink: 0,
    },
    headerActionBtn: {
      width: ICON_TOUCH_TARGET,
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
      backgroundColor: tokens.dangerSubtle,
      borderColor: C.danger,
    },
    panicText: { fontWeight: "900", color: C.danger },
    discText: { fontWeight: "900", color: C.fg },
    h1: {
      ...T.labelCaps(C),
      fontSize: 16,
      fontWeight: "600",
      color: C.fg,
      letterSpacing: 2,
    },
  });
}
