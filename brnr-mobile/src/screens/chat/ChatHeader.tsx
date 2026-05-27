import { MaterialIcons } from "@expo/vector-icons";
import * as Clipboard from "expo-clipboard";
import React from "react";
import { Animated, StyleSheet, Text, View } from "react-native";
import { AnimatedLockIcon } from "../../components/AnimatedLockIcon";
import { GlassCard } from "../../components/GlassCard";
import { PressableScale } from "../../components/PressableScale";
import { SecureSessionPill, type SecurePillVariant } from "../../components/SecureSessionPill";
import type { ConnectionStatus } from "../../state/session";
import { A11Y } from "../../styles/accessibility";
import { IconHitSlop, IconSizes, ICON_TOUCH_TARGET } from "../../styles/icons";
import { Copy } from "../../styles/microcopy";
import { rf, rlh, rs } from "../../styles/scale";
import { SR } from "../../styles/spacing";
import { fonts, R, type MatrixColors } from "../../styles/theme";
import type { SemanticTokens } from "../../styles/tokens";
import { T } from "../../styles/typography";
import { useAppTheme } from "../../theme/AppThemeContext";

type Props = Readonly<{
  chatId: string;
  status: ConnectionStatus;
  onShare: () => void;
  onOpenSecuritySheet: () => void;
  onOpenOverflowMenu: () => void;
  onCopyChatId?: () => void;
  reduceMotion?: boolean;
  e2eeActive?: boolean;
  securePillVariant?: SecurePillVariant;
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
  // Crossfade on status state changes: dip to 0, then return to 1
  const pillOpacity = React.useRef(new Animated.Value(1)).current;
  const reduceMotion = props.reduceMotion ?? false;

  React.useEffect(() => {
    if (reduceMotion) return;
    pillOpacity.stopAnimation();
    Animated.sequence([
      Animated.timing(pillOpacity, {
        toValue: 0,
        duration: 80,
        useNativeDriver: true,
      }),
      Animated.timing(pillOpacity, {
        toValue: 1,
        duration: 120,
        useNativeDriver: true,
      }),
    ]).start();
  }, [headerStatus, pillOpacity, reduceMotion]);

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

  async function handleCopyChatId(): Promise<void> {
    try {
      await Clipboard.setStringAsync(props.chatId);
      props.onCopyChatId?.();
    } catch {
      // ignore clipboard errors silently
    }
  }

  return (
    <GlassCard style={styles.header}>
      {/* Left: status pill + chat ID */}
      <View style={styles.headerLeft}>
        <Animated.View style={[styles.statusPulseWrap, { opacity: pillOpacity }]}>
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
            <Text
              style={[
                styles.statusText,
                headerStatus === "connected" ? styles.statusTextConnected : null,
              ]}
              numberOfLines={1}
              ellipsizeMode="tail"
            >
              {statusLabel(headerStatus)}
            </Text>
          </View>
        </Animated.View>

        {/* Chat ID: monospaced, tap to copy */}
        <PressableScale
          accessibilityRole="button"
          accessibilityLabel={A11Y.labels.copyChatId ?? Copy.actions.copyChatId}
          accessibilityHint={A11Y.hints.copyChatId ?? Copy.chat.copyChatIdHint}
          onPress={() => void handleCopyChatId()}
          haptic="light"
          hitSlop={IconHitSlop.compact}
          style={styles.chatIdRow}
        >
          <Text style={styles.chatIdText} numberOfLines={1}>
            {props.chatId}
          </Text>
          <MaterialIcons
            name="content-copy"
            size={rs(11)}
            color={C.muted}
            style={styles.chatIdCopyIcon}
          />
        </PressableScale>

        {/* Secure session pill — shown when e2ee state is known */}
        {props.securePillVariant ? (
          <SecureSessionPill
            variant={props.securePillVariant}
            style={styles.securePill}
          />
        ) : null}
      </View>

      {/* Right: action buttons */}
      <View style={styles.headerActions}>
        {/* E2EE lock — always shown; state-aware animation */}
        <PressableScale
          accessibilityRole="button"
          accessibilityLabel={A11Y.labels.encryptionDetails}
          accessibilityHint={A11Y.hints.encryptionDetails}
          onPress={props.onOpenSecuritySheet}
          haptic="light"
          hitSlop={IconHitSlop.comfortable}
          style={[
            styles.headerActionBtn,
            props.e2eeActive ? styles.headerActionBtnE2EE : null,
          ]}
        >
          <AnimatedLockIcon
            state={props.e2eeActive ? "locked" : "unlocked"}
            size={IconSizes.md}
          />
        </PressableScale>

        <PressableScale
          accessibilityRole="button"
          accessibilityLabel={A11Y.labels.shareChatId}
          accessibilityHint={A11Y.hints.shareChatId}
          onPress={props.onShare}
          enableGlow
          glowStyle="soft"
          haptic="light"
          hitSlop={IconHitSlop.comfortable}
          style={styles.headerActionBtn}
        >
          <MaterialIcons
            name="share"
            size={IconSizes.md}
            color={C.fg}
          />
        </PressableScale>

        <PressableScale
          accessibilityRole="button"
          accessibilityLabel={A11Y.labels.chatActions}
          accessibilityHint={A11Y.hints.chatActions}
          onPress={props.onOpenOverflowMenu}
          haptic="light"
          hitSlop={IconHitSlop.comfortable}
          style={styles.headerActionBtn}
        >
          <MaterialIcons
            name="more-horiz"
            size={IconSizes.md}
            color={C.fg}
          />
        </PressableScale>
      </View>
    </GlassCard>
  );
}

function createStyles(
  C: MatrixColors,
  tokens: SemanticTokens,
): ReturnType<typeof StyleSheet.create> {
  return StyleSheet.create({
    header: {
      paddingHorizontal: SR.S3,
      paddingTop: SR.S2,
      paddingBottom: SR.S2,
      borderBottomWidth: 1,
      borderBottomColor: tokens.dividerSubtle,
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      gap: SR.S2,
      borderRadius: 0,
      fontFamily: fonts.regular,
      ...tokens.shadowSoft,
    },
    headerLeft: {
      flex: 1,
      minWidth: 0,
      gap: rs(3),
    },
    securePill: {
      alignSelf: "flex-start",
    },
    statusPulseWrap: {
      position: "relative",
      borderRadius: R.pill,
      overflow: "visible",
    },
    statusPill: {
      flexDirection: "row",
      alignItems: "center",
      gap: SR.S1,
      borderRadius: R.pill,
      borderWidth: 1,
      paddingHorizontal: SR.S2,
      paddingVertical: rs(4),
      minHeight: rs(22),
      minWidth: 0,
      alignSelf: "flex-start",
    },
    statusText: {
      ...T.labelCaps(C),
      fontSize: rf(10),
      letterSpacing: 0.6,
      flexShrink: 1,
      color: tokens.textMuted,
    },
    statusTextConnected: {
      color: C.fg,
    },
    statusDot: {
      width: rs(6),
      height: rs(6),
      borderRadius: R.pill,
    },
    status_connected: {
      borderColor: tokens.borderAccent,
      backgroundColor: tokens.surfaceAccent,
    },
    status_connecting: {
      borderColor: tokens.dividerSubtle,
      backgroundColor: tokens.surface2,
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
    statusDot_connecting: { backgroundColor: C.muted },
    statusDot_offline: { backgroundColor: tokens.textMuted },
    statusDot_error: { backgroundColor: C.danger },
    connectingDotStatic: { opacity: 1 },
    chatIdRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: rs(4),
      alignSelf: "flex-start",
    },
    chatIdText: {
      ...T.mono(C),
      fontSize: rf(12),
      color: C.muted,
      letterSpacing: 0.8,
      lineHeight: rlh(12, 17),
      textTransform: "uppercase",
      flexShrink: 1,
    },
    chatIdCopyIcon: {
      opacity: 0.55,
      flexShrink: 0,
    },
    headerActions: {
      flexDirection: "row",
      alignItems: "center",
      gap: rs(6),
      flexShrink: 0,
    },
    headerActionBtn: {
      width: ICON_TOUCH_TARGET,
      height: ICON_TOUCH_TARGET,
      borderRadius: R.pill,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: tokens.surface1,
      borderWidth: 1,
      borderColor: tokens.dividerSubtle,
    },
    headerActionBtnE2EE: {
      borderColor: tokens.borderAccent,
      backgroundColor: tokens.surfaceAccent,
    },
  });
}
