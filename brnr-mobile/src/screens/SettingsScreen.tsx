import Constants from "expo-constants";
import React from "react";
import {
  ActivityIndicator,
  Animated,
  ScrollView,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { AmbientBackground } from "../components/ambient/AmbientBackground";
import { PressableScale } from "../components/PressableScale";
import { useReduceMotion } from "../hooks/useReduceMotion";
import {
  THEME_MODE_DARK,
  THEME_MODE_LIGHT,
  THEME_MODE_SYSTEM,
  type ThemeMode,
} from "../state/preferences";
import { getDuration, MotionCurves, MotionDurations } from "../styles/motion";
import { S } from "../styles/spacing";
import { fonts, type MatrixColors } from "../styles/theme";
import type { SemanticTokens } from "../styles/tokens";
import { useAppTheme } from "../theme/AppThemeContext";
import {
  getNotificationPermissionStatus,
  notificationsSupportedInCurrentRuntime,
  requestNotificationPermissionStatus,
} from "../utils/notifications";

type Props = Readonly<{
  themeMode: ThemeMode;
  hapticsEnabled: boolean;
  soundsEnabled: boolean;
  onThemeModeChange: (mode: ThemeMode) => void;
  onHapticsEnabledChange: (enabled: boolean) => void;
  onSoundsEnabledChange: (enabled: boolean) => void;
  onResetOnboarding: () => void;
  onBack: () => void;
}>;

type NotificationState = "granted" | "denied" | "undetermined" | "unknown";

function formatNotificationStatus(status: NotificationState): string {
  if (status === "granted") return "Granted";
  if (status === "denied") return "Denied";
  if (status === "undetermined") return "Undetermined";
  return "Unknown";
}

function readVersionLabel(): string {
  const version = Constants.expoConfig?.version ?? "unknown";
  const iosBuild = Constants.expoConfig?.ios?.buildNumber;
  const androidBuild = Constants.expoConfig?.android?.versionCode;
  const build = iosBuild ?? (androidBuild ? String(androidBuild) : null);
  return build ? `${version} (${build})` : version;
}

export function SettingsScreen(props: Props): React.ReactElement {
  const { colors: C, tokens: T } = useAppTheme();
  const { reduceMotion } = useReduceMotion();
  const { width: windowWidth } = useWindowDimensions();
  const themeSegmentWidth = React.useMemo(
    () => Math.floor(windowWidth / 3),
    [windowWidth],
  );
  const styles = React.useMemo(
    () => createStyles(C, T, themeSegmentWidth),
    [C, T, themeSegmentWidth],
  );
  const [notificationState, setNotificationState] =
    React.useState<NotificationState>("unknown");
  const [requestingNotifications, setRequestingNotifications] =
    React.useState(false);
  const segmentOpacity = React.useRef(new Animated.Value(1)).current;
  const segmentShiftY = React.useRef(new Animated.Value(0)).current;

  React.useEffect(() => {
    void (async () => {
      const status = await getNotificationPermissionStatus();
      setNotificationState(status);
    })();
  }, []);

  React.useEffect(() => {
    if (reduceMotion) {
      segmentOpacity.setValue(1);
      segmentShiftY.setValue(0);
      return;
    }
    segmentOpacity.setValue(0.88);
    segmentShiftY.setValue(2);
    Animated.parallel([
      Animated.timing(segmentOpacity, {
        toValue: 1,
        duration: getDuration(MotionDurations.standard, reduceMotion),
        easing: MotionCurves.out,
        useNativeDriver: true,
      }),
      Animated.timing(segmentShiftY, {
        toValue: 0,
        duration: getDuration(MotionDurations.standard, reduceMotion),
        easing: MotionCurves.out,
        useNativeDriver: true,
      }),
    ]).start();
  }, [props.themeMode, reduceMotion, segmentOpacity, segmentShiftY]);

  async function requestNotifications(): Promise<void> {
    if (requestingNotifications) return;
    setRequestingNotifications(true);
    try {
      const status = await requestNotificationPermissionStatus();
      setNotificationState(status);
    } catch {
      setNotificationState("unknown");
    } finally {
      setRequestingNotifications(false);
    }
  }

  const versionLabel = React.useMemo(readVersionLabel, []);

  return (
    <SafeAreaView style={styles.safe} edges={["top", "bottom"]}>
      <View style={styles.root}>
        <AmbientBackground />
        <View style={styles.topRow}>
          <PressableScale
            accessibilityRole="button"
            onPress={props.onBack}
            style={styles.ghostBtn}
          >
            <Text style={styles.ghostBtnText}>Back</Text>
          </PressableScale>
          <Text style={styles.title}>Settings</Text>
          <View style={styles.rightSpacer} />
        </View>

        <ScrollView
          style={styles.scroll}
          contentContainerStyle={styles.scrollContent}
          showsVerticalScrollIndicator={false}
        >
          <View style={styles.card}>
            <Text style={styles.sectionTitle}>Theme</Text>
            <Animated.View
              style={[
                styles.segmentRow,
                {
                  opacity: segmentOpacity,
                  transform: [{ translateY: segmentShiftY }],
                },
              ]}
            >
              {(
                [THEME_MODE_SYSTEM, THEME_MODE_LIGHT, THEME_MODE_DARK] as const
              ).map((mode, index) => {
                const selected = props.themeMode === mode;
                return (
                  <PressableScale
                    key={mode}
                    accessibilityRole="button"
                    onPress={() => props.onThemeModeChange(mode)}
                    haptic="light"
                    style={[
                      styles.segmentBtn,
                      index > 0 ? styles.segmentBtnDivider : null,
                      selected ? styles.segmentBtnActive : null,
                    ]}
                  >
                    <Text
                      style={[
                        styles.segmentBtnText,
                        selected ? styles.segmentBtnTextActive : null,
                      ]}
                    >
                      {mode}
                    </Text>
                  </PressableScale>
                );
              })}
            </Animated.View>
          </View>

          <View style={styles.card}>
            <Text style={styles.sectionTitle}>Feedback</Text>
            <PressableScale
              accessibilityRole="switch"
              accessibilityState={{ checked: props.hapticsEnabled }}
              onPress={() =>
                props.onHapticsEnabledChange(!props.hapticsEnabled)
              }
              haptic="light"
              style={[
                styles.toggleRow,
                props.hapticsEnabled ? styles.toggleRowOn : null,
              ]}
            >
              <Text style={styles.toggleLabel}>Haptics</Text>
              <View
                style={[
                  styles.togglePill,
                  props.hapticsEnabled ? styles.togglePillOn : null,
                ]}
              >
                <Text
                  style={[
                    styles.togglePillText,
                    props.hapticsEnabled ? styles.togglePillTextOn : null,
                  ]}
                >
                  {props.hapticsEnabled ? "On" : "Off"}
                </Text>
              </View>
            </PressableScale>
            <PressableScale
              accessibilityRole="switch"
              accessibilityState={{ checked: props.soundsEnabled }}
              onPress={() => props.onSoundsEnabledChange(!props.soundsEnabled)}
              haptic="light"
              style={[
                styles.toggleRow,
                props.soundsEnabled ? styles.toggleRowOn : null,
              ]}
            >
              <View style={styles.toggleLabelCol}>
                <Text style={styles.toggleLabel}>Sounds</Text>
                <Text style={styles.metaText}>
                  Sound effects (off by default)
                </Text>
              </View>
              <View
                style={[
                  styles.togglePill,
                  props.soundsEnabled ? styles.togglePillOn : null,
                ]}
              >
                <Text
                  style={[
                    styles.togglePillText,
                    props.soundsEnabled ? styles.togglePillTextOn : null,
                  ]}
                >
                  {props.soundsEnabled ? "On" : "Off"}
                </Text>
              </View>
            </PressableScale>
          </View>

          <View style={styles.card}>
            <Text style={styles.sectionTitle}>Privacy</Text>
            <Text style={styles.toggleLabel}>
              Capture protection (enabled in chat)
            </Text>
            <Text style={styles.metaText}>
              Attempts to block screen capture while chat is open. Some devices
              may still allow screenshots.
            </Text>
          </View>

          <View style={styles.card}>
            <Text style={styles.sectionTitle}>Notifications</Text>
            <Text style={styles.metaText}>
              Permission: {formatNotificationStatus(notificationState)}
            </Text>
            {!notificationsSupportedInCurrentRuntime() ? (
              <Text style={styles.metaText}>
                Expo Go does not support remote push registration. Use a development build.
              </Text>
            ) : null}
            <PressableScale
              accessibilityRole="button"
              onPress={() => void requestNotifications()}
              disabled={requestingNotifications || !notificationsSupportedInCurrentRuntime()}
              haptic="light"
              sound="tap"
              enableGlow
              glowStyle="soft"
              style={[
                styles.inlineBtn,
                requestingNotifications ? styles.dim : null,
              ]}
            >
              {requestingNotifications ? (
                <ActivityIndicator color={C.fg} />
              ) : (
                <Text style={styles.inlineBtnText}>Request permission</Text>
              )}
            </PressableScale>
          </View>

          <View style={styles.card}>
            <Text style={styles.sectionTitle}>App</Text>
            <Text style={styles.metaText}>Version: {versionLabel}</Text>
            <PressableScale
              accessibilityRole="button"
              onPress={props.onResetOnboarding}
              haptic="light"
              style={styles.inlineBtn}
            >
              <Text style={styles.inlineBtnText}>Reset onboarding</Text>
            </PressableScale>
          </View>
        </ScrollView>
      </View>
    </SafeAreaView>
  );
}

function createStyles(
  C: MatrixColors,
  T: SemanticTokens,
  themeSegmentWidth: number,
): ReturnType<typeof StyleSheet.create> {
  return StyleSheet.create({
    safe: {
      flex: 1,
      backgroundColor: C.bg,
    },
    root: {
      flex: 1,
      backgroundColor: C.bg,
      paddingHorizontal: S.S4,
      paddingTop: S.S1,
    },
    scroll: { flex: 1 },
    scrollContent: {
      gap: S.S3,
      paddingBottom: S.S4,
    },
    topRow: {
      marginTop: S.S1,
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
    },
    title: {
      color: C.fg,
      fontFamily: fonts.bold,
      fontSize: 18,
      textTransform: "uppercase",
      letterSpacing: 1,
    },
    rightSpacer: {
      width: 58,
    },
    ghostBtn: {
      borderWidth: 1,
      borderColor: T.dividerSubtle,
      borderRadius: 999,
      paddingHorizontal: S.S3,
      paddingVertical: S.S2,
      backgroundColor: T.surface1,
      minWidth: 58,
      minHeight: 42,
      alignItems: "center",
      justifyContent: "center",
    },
    ghostBtnText: {
      color: C.fg,
      textTransform: "uppercase",
      fontSize: 12,
      fontFamily: fonts.semibold,
      letterSpacing: 0.5,
    },
    card: {
      borderWidth: 1,
      borderColor: T.dividerSubtle,
      borderRadius: 14,
      backgroundColor: T.surface1,
      padding: S.S3,
      gap: S.S2,
    },
    sectionTitle: {
      color: C.fg,
      fontFamily: fonts.semibold,
      fontSize: 12,
      textTransform: "uppercase",
      letterSpacing: 0.4,
    },
    segmentRow: {
      flexDirection: "row",
      borderWidth: 1,
      borderColor: T.dividerSubtle,
      borderRadius: 6,
      overflow: "hidden",
      backgroundColor: T.surface2,
      alignSelf: "center",
    },
    segmentBtn: {
      width: themeSegmentWidth,
      paddingVertical: 5,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: "transparent",
    },
    segmentBtnDivider: {
      borderLeftWidth: 2,
      borderLeftColor: T.dividerSubtle,
    },
    segmentBtnActive: {
      backgroundColor: C.fg,
      borderColor: C.fg,
    },
    segmentBtnText: {
      color: C.fg,
      fontFamily: fonts.semibold,
      fontSize: 12,
      textTransform: "uppercase",
    },
    segmentBtnTextActive: {
      color: C.bg,
    },
    metaText: {
      color: T.textMuted,
      fontFamily: fonts.regular,
      fontSize: 13,
      lineHeight: 18,
      flexShrink: 1,
    },
    toggleRow: {
      minHeight: 48,
      borderWidth: 1,
      borderColor: T.dividerSubtle,
      borderRadius: 10,
      paddingHorizontal: S.S3,
      paddingVertical: S.S2,
      backgroundColor: T.surface2,
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      gap: 10,
    },
    toggleRowOn: {
      borderColor: C.fg,
    },
    toggleLabelCol: {
      flex: 1,
      gap: 4,
    },
    toggleLabel: {
      color: C.fg,
      fontFamily: fonts.semibold,
      fontSize: 14,
      flexShrink: 1,
    },
    togglePill: {
      minWidth: 56,
      borderRadius: 999,
      borderWidth: 1,
      borderColor: T.dividerSubtle,
      backgroundColor: T.surface1,
      paddingHorizontal: S.S3,
      paddingVertical: 6,
      alignItems: "center",
    },
    togglePillOn: {
      borderColor: C.fg,
      backgroundColor: C.fg,
    },
    togglePillText: {
      color: C.fg,
      fontFamily: fonts.semibold,
      fontSize: 12,
      textTransform: "uppercase",
      letterSpacing: 0.4,
    },
    togglePillTextOn: {
      color: C.bg,
    },
    inlineBtn: {
      alignSelf: "flex-start",
      marginTop: 2,
      borderWidth: 1,
      borderColor: T.dividerSubtle,
      borderRadius: 10,
      paddingHorizontal: S.S3,
      paddingVertical: 8,
      backgroundColor: T.surface2,
      minHeight: 44,
      minWidth: 160,
      alignItems: "center",
      justifyContent: "center",
    },
    inlineBtnText: {
      color: C.fg,
      fontFamily: fonts.semibold,
      fontSize: 12,
      textTransform: "uppercase",
    },
    dim: {
      opacity: 0.65,
    },
  });
}
