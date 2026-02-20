import Constants from "expo-constants";
import React from "react";
import {
    ActivityIndicator,
    Animated,
    ScrollView,
    StyleSheet,
    Text,
    useWindowDimensions,
    View
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { AmbientBackground } from "../components/ambient/AmbientBackground";
import { PressableScale } from "../components/PressableScale";
import { useReduceMotion } from "../hooks/useReduceMotion";
import {
    THEME_MODE_DARK,
    THEME_MODE_LIGHT,
    THEME_MODE_SYSTEM,
    type ThemeMode
} from "../state/preferences";
import { A11Y, buildThemeModeA11yLabel } from "../styles/accessibility";
import { Copy } from "../styles/microcopy";
import { getDuration, MotionCurves, MotionDurations } from "../styles/motion";
import { rs } from "../styles/scale";
import { SR } from "../styles/spacing";
import { R, type MatrixColors } from "../styles/theme";
import type { SemanticTokens } from "../styles/tokens";
import { T as Ty } from "../styles/typography";
import { useAppTheme } from "../theme/AppThemeContext";
import {
    getNotificationPermissionStatus,
    notificationsSupportedInCurrentRuntime,
    requestNotificationPermissionStatus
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
  if (status === "granted") return Copy.settings.notificationStatus.granted;
  if (status === "denied") return Copy.settings.notificationStatus.denied;
  if (status === "undetermined")
    return Copy.settings.notificationStatus.undetermined;
  return Copy.settings.notificationStatus.unknown;
}

function readVersionLabel(): string {
  const version = Constants.expoConfig?.version ?? Copy.app.unknown;
  const iosBuild = Constants.expoConfig?.ios?.buildNumber;
  const androidBuild = Constants.expoConfig?.android?.versionCode;
  const build = iosBuild ?? (androidBuild ? String(androidBuild) : null);
  return build ? `${version} (${build})` : version;
}

export function SettingsScreen(props: Props): React.ReactElement {
  const { colors: C, tokens } = useAppTheme();
  const { reduceMotion } = useReduceMotion();
  const { width: windowWidth } = useWindowDimensions();
  const themeSegmentWidth = React.useMemo(
    () => Math.floor(windowWidth / 3),
    [windowWidth],
  );
  const styles = React.useMemo(
    () => createStyles(C, tokens, themeSegmentWidth),
    [C, tokens, themeSegmentWidth],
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
            accessibilityLabel={A11Y.labels.back}
            accessibilityHint={A11Y.hints.back}
            onPress={props.onBack}
            style={styles.ghostBtn}
          >
            <Text style={styles.ghostBtnText}>{Copy.actions.back}</Text>
          </PressableScale>
          <Text style={styles.title}>{Copy.settings.title}</Text>
          <View style={styles.rightSpacer} />
        </View>

        <ScrollView
          style={styles.scroll}
          contentContainerStyle={styles.scrollContent}
          showsVerticalScrollIndicator={false}
        >
          <View style={styles.card}>
            <Text style={styles.sectionTitle}>{Copy.settings.theme}</Text>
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
                const modeLabel =
                  mode === THEME_MODE_SYSTEM
                    ? Copy.settings.themeModeSystem
                    : mode === THEME_MODE_LIGHT
                      ? Copy.settings.themeModeLight
                      : Copy.settings.themeModeDark;
                return (
                  <PressableScale
                    key={mode}
                    accessibilityRole="button"
                    accessibilityLabel={buildThemeModeA11yLabel(mode)}
                    accessibilityHint={A11Y.hints.themeMode}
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
                      {modeLabel}
                    </Text>
                  </PressableScale>
                );
              })}
            </Animated.View>
          </View>

          <View style={styles.card}>
            <Text style={styles.sectionTitle}>{Copy.settings.feedback}</Text>
            <PressableScale
              accessibilityRole="switch"
              accessibilityLabel={A11Y.labels.haptics}
              accessibilityHint={A11Y.hints.haptics}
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
              <Text style={styles.toggleLabel}>{Copy.settings.haptics}</Text>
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
                  {props.hapticsEnabled ? Copy.settings.on : Copy.settings.off}
                </Text>
              </View>
            </PressableScale>
            <PressableScale
              accessibilityRole="switch"
              accessibilityLabel={A11Y.labels.sounds}
              accessibilityHint={A11Y.hints.sounds}
              accessibilityState={{ checked: props.soundsEnabled }}
              onPress={() => props.onSoundsEnabledChange(!props.soundsEnabled)}
              haptic="light"
              style={[
                styles.toggleRow,
                props.soundsEnabled ? styles.toggleRowOn : null,
              ]}
            >
              <View style={styles.toggleLabelCol}>
                <Text style={styles.toggleLabel}>{Copy.settings.sounds}</Text>
                <Text style={styles.metaText}>
                  {Copy.settings.soundEffectsOffByDefault}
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
                  {props.soundsEnabled ? Copy.settings.on : Copy.settings.off}
                </Text>
              </View>
            </PressableScale>
          </View>

          <View style={styles.card}>
            <Text style={styles.sectionTitle}>{Copy.settings.privacy}</Text>
            <Text style={styles.toggleLabel}>
              {Copy.settings.captureProtection}
            </Text>
            <Text style={styles.metaText}>
              {Copy.settings.captureProtectionBody}
            </Text>
          </View>

          <View style={styles.card}>
            <Text style={styles.sectionTitle}>{Copy.settings.notifications}</Text>
            <Text style={styles.metaText}>
              {Copy.settings.permissionPrefix}{" "}
              {formatNotificationStatus(notificationState)}
            </Text>
            {!notificationsSupportedInCurrentRuntime() ? (
              <Text style={styles.metaText}>
                {Copy.settings.expoGoNotificationUnsupported}
              </Text>
            ) : null}
            <PressableScale
              accessibilityRole="button"
              accessibilityLabel={A11Y.labels.requestNotificationPermission}
              accessibilityHint={A11Y.hints.requestNotificationPermission}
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
                <Text style={styles.inlineBtnText}>
                  {Copy.settings.requestPermission}
                </Text>
              )}
            </PressableScale>
          </View>

          <View style={styles.card}>
            <Text style={styles.sectionTitle}>{Copy.settings.app}</Text>
            <Text style={styles.metaText}>
              {Copy.app.versionPrefix} {versionLabel}
            </Text>
            <PressableScale
              accessibilityRole="button"
              accessibilityLabel={A11Y.labels.resetOnboarding}
              accessibilityHint={A11Y.hints.resetOnboarding}
              onPress={props.onResetOnboarding}
              haptic="light"
              style={styles.inlineBtn}
            >
              <Text style={styles.inlineBtnText}>
                {Copy.settings.resetOnboarding}
              </Text>
            </PressableScale>
          </View>
        </ScrollView>
      </View>
    </SafeAreaView>
  );
}

function createStyles(
  C: MatrixColors,
  tokens: SemanticTokens,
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
      paddingHorizontal: SR.S4,
      paddingTop: SR.S1,
    },
    scroll: { flex: 1 },
    scrollContent: {
      gap: SR.S3,
      paddingBottom: SR.S4,
    },
    topRow: {
      marginTop: SR.S1,
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
    },
    title: {
      ...Ty.headline(C),
    },
    rightSpacer: {
      width: rs(58),
    },
    ghostBtn: {
      borderWidth: 1,
      borderColor: tokens.dividerSubtle,
      borderRadius: R.pill,
      paddingHorizontal: SR.S3,
      paddingVertical: SR.S2,
      backgroundColor: tokens.surfaceRaised,
      minWidth: rs(58),
      minHeight: rs(42),
      alignItems: "center",
      justifyContent: "center",
    },
    ghostBtnText: {
      ...Ty.bodyStrong(C),
      color: C.fg,
    },
    card: {
      borderWidth: 1,
      borderColor: tokens.dividerSubtle,
      borderRadius: R.lg,
      backgroundColor: tokens.surfaceRaised,
      padding: SR.S3,
      gap: SR.S2,
      ...tokens.shadowSoft,
    },
    sectionTitle: {
      ...Ty.labelCaps(C),
    },
    segmentRow: {
      flexDirection: "row",
      borderWidth: 1,
      borderColor: tokens.dividerSubtle,
      borderRadius: R.sm,
      overflow: "hidden",
      backgroundColor: tokens.surface2,
      alignSelf: "center",
    },
    segmentBtn: {
      width: themeSegmentWidth,
      paddingVertical: rs(5),
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: "transparent",
    },
    segmentBtnDivider: {
      borderLeftWidth: 2,
      borderLeftColor: tokens.dividerSubtle,
    },
    segmentBtnActive: {
      backgroundColor: C.fg,
      borderColor: C.fg,
    },
    segmentBtnText: {
      ...Ty.labelCaps(C),
      color: C.fg,
      textTransform: "uppercase",
    },
    segmentBtnTextActive: {
      color: C.bg,
    },
    metaText: {
      ...Ty.body(C),
      color: tokens.textMuted,
      flexShrink: 1,
    },
    toggleRow: {
      minHeight: 48,
      borderWidth: 1,
      borderColor: tokens.dividerSubtle,
      borderRadius: R.md,
      paddingHorizontal: SR.S3,
      paddingVertical: SR.S2,
      backgroundColor: tokens.surface2,
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      gap: rs(10),
    },
    toggleRowOn: {
      borderColor: C.fg,
    },
    toggleLabelCol: {
      flex: 1,
      gap: SR.S1,
    },
    toggleLabel: {
      ...Ty.bodyStrong(C),
      flexShrink: 1,
    },
    togglePill: {
      minWidth: 56,
      borderRadius: R.pill,
      borderWidth: 1,
      borderColor: tokens.dividerSubtle,
      backgroundColor: tokens.surfaceRaised,
      paddingHorizontal: SR.S3,
      paddingVertical: rs(6),
      alignItems: "center",
    },
    togglePillOn: {
      borderColor: C.fg,
      backgroundColor: C.fg,
    },
    togglePillText: {
      ...Ty.labelCaps(C),
      color: C.fg,
      textTransform: "uppercase",
      letterSpacing: 0.4,
    },
    togglePillTextOn: {
      color: C.bg,
    },
    inlineBtn: {
      alignSelf: "flex-start",
      marginTop: rs(2),
      borderWidth: 1,
      borderColor: tokens.dividerSubtle,
      borderRadius: R.md,
      paddingHorizontal: SR.S3,
      paddingVertical: SR.S2,
      backgroundColor: tokens.surface2,
      minHeight: 44,
      minWidth: rs(160),
      alignItems: "center",
      justifyContent: "center",
    },
    inlineBtnText: {
      ...Ty.labelCaps(C),
      color: C.fg,
      textTransform: "uppercase",
    },
    dim: {
      opacity: 0.65,
    },
  });
}
