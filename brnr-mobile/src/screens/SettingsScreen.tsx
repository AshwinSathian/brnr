import Constants from "expo-constants";
import React from "react";
import {
    ActivityIndicator,
    Animated,
    Easing,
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
import { rf, rs } from "../styles/scale";
import { SR } from "../styles/spacing";
import { fonts, R, type MatrixColors } from "../styles/theme";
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
  if (status === "undetermined") return Copy.settings.notificationStatus.undetermined;
  return Copy.settings.notificationStatus.unknown;
}

function readVersionLabel(): string {
  const version = Constants.expoConfig?.version ?? Copy.app.unknown;
  const iosBuild = Constants.expoConfig?.ios?.buildNumber;
  const androidBuild = Constants.expoConfig?.android?.versionCode;
  const build = iosBuild ?? (androidBuild ? String(androidBuild) : null);
  return build ? `${version} (${build})` : version;
}

/** Animated native-style toggle switch */
function ToggleSwitch(props: Readonly<{ value: boolean; onToggle: () => void; disabled?: boolean }>): React.ReactElement {
  const { colors: C } = useAppTheme();
  const thumb = React.useRef(new Animated.Value(props.value ? 1 : 0)).current;
  const { reduceMotion } = useReduceMotion();

  React.useEffect(() => {
    Animated.timing(thumb, {
      toValue: props.value ? 1 : 0,
      duration: getDuration(180, reduceMotion),
      easing: Easing.out(Easing.cubic),
      useNativeDriver: false,
    }).start();
  }, [props.value, thumb, reduceMotion]);

  const trackColor = thumb.interpolate({
    inputRange: [0, 1],
    outputRange: ["rgba(255,255,255,0.08)", C.fg],
  });
  const thumbLeft = thumb.interpolate({
    inputRange: [0, 1],
    outputRange: [rs(3), rs(21)],
  });

  return (
    <PressableScale
      accessibilityRole="switch"
      onPress={props.onToggle}
      disabled={props.disabled}
      pressedScale={0.95}
      style={{ opacity: props.disabled ? 0.4 : 1 }}
    >
      <Animated.View
        style={{
          width: rs(44),
          height: rs(26),
          borderRadius: rs(13),
          backgroundColor: trackColor,
          borderWidth: 1,
          borderColor: "rgba(255,255,255,0.12)",
          justifyContent: "center",
        }}
      >
        <Animated.View
          style={{
            position: "absolute",
            left: thumbLeft,
            width: rs(20),
            height: rs(20),
            borderRadius: rs(10),
            backgroundColor: props.value ? C.bg : "rgba(255,255,255,0.55)",
            shadowColor: "#000",
            shadowOpacity: 0.3,
            shadowRadius: 4,
            shadowOffset: { width: 0, height: 1 },
          }}
        />
      </Animated.View>
    </PressableScale>
  );
}

export function SettingsScreen(props: Props): React.ReactElement {
  const { colors: C, tokens } = useAppTheme();
  const { reduceMotion } = useReduceMotion();
  const { width: windowWidth } = useWindowDimensions();
  const themeSegmentWidth = React.useMemo(
    () => Math.floor((windowWidth - SR.S4 * 2 - SR.S3 * 2) / 3),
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

  // Screen entrance
  const screenOpacity = React.useRef(new Animated.Value(0)).current;
  const screenY = React.useRef(new Animated.Value(rs(18))).current;
  const hasEntered = React.useRef(false);

  React.useEffect(() => {
    void (async () => {
      const status = await getNotificationPermissionStatus();
      setNotificationState(status);
    })();
  }, []);

  React.useEffect(() => {
    if (hasEntered.current) return;
    hasEntered.current = true;
    if (reduceMotion) {
      screenOpacity.setValue(1);
      screenY.setValue(0);
      return;
    }
    Animated.parallel([
      Animated.timing(screenOpacity, {
        toValue: 1,
        duration: getDuration(MotionDurations.standard, reduceMotion),
        easing: MotionCurves.out,
        useNativeDriver: true,
      }),
      Animated.timing(screenY, {
        toValue: 0,
        duration: getDuration(MotionDurations.slow, reduceMotion),
        easing: MotionCurves.out,
        useNativeDriver: true,
      }),
    ]).start();
  }, [reduceMotion, screenOpacity, screenY]);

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

        {/* Header */}
        <View style={styles.topRow}>
          <PressableScale
            accessibilityRole="button"
            accessibilityLabel={A11Y.labels.back}
            accessibilityHint={A11Y.hints.back}
            onPress={props.onBack}
            style={styles.backBtn}
          >
            <Text style={styles.backBtnText}>{Copy.actions.back}</Text>
          </PressableScale>
          <Text style={styles.title}>{Copy.settings.title}</Text>
          <View style={styles.rightSpacer} />
        </View>

        <Animated.ScrollView
          style={styles.scroll}
          contentContainerStyle={styles.scrollContent}
          showsVerticalScrollIndicator={false}
          scrollIndicatorInsets={{ right: 1 }}
          // Apply entrance animation via Animated.ScrollView
        >
          <Animated.View
            style={{ opacity: screenOpacity, transform: [{ translateY: screenY }] }}
          >
            {/* Theme */}
            <View style={styles.section}>
              <Text style={styles.sectionLabel}>{Copy.settings.theme}</Text>
              <View style={styles.card}>
                <View style={styles.segmentRow}>
                  {(
                    [THEME_MODE_SYSTEM, THEME_MODE_LIGHT, THEME_MODE_DARK] as const
                  ).map((mode, index) => {
                    const selected = props.themeMode === mode;
                    const label =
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
                          {label}
                        </Text>
                      </PressableScale>
                    );
                  })}
                </View>
              </View>
            </View>

            {/* Feedback */}
            <View style={styles.section}>
              <Text style={styles.sectionLabel}>{Copy.settings.feedback}</Text>
              <View style={styles.card}>
                <View style={styles.switchRow}>
                  <Text style={styles.switchLabel}>{Copy.settings.haptics}</Text>
                  <ToggleSwitch
                    value={props.hapticsEnabled}
                    onToggle={() => props.onHapticsEnabledChange(!props.hapticsEnabled)}
                  />
                </View>
                <View style={styles.cardDivider} />
                <View style={styles.switchRow}>
                  <View style={styles.switchLabelCol}>
                    <Text style={styles.switchLabel}>{Copy.settings.sounds}</Text>
                    <Text style={styles.switchMeta}>{Copy.settings.soundEffectsOffByDefault}</Text>
                  </View>
                  <ToggleSwitch
                    value={props.soundsEnabled}
                    onToggle={() => props.onSoundsEnabledChange(!props.soundsEnabled)}
                  />
                </View>
              </View>
            </View>

            {/* Privacy */}
            <View style={styles.section}>
              <Text style={styles.sectionLabel}>{Copy.settings.privacy}</Text>
              <View style={styles.card}>
                <Text style={styles.switchLabel}>{Copy.settings.captureProtection}</Text>
                <Text style={styles.bodyText}>{Copy.settings.captureProtectionBody}</Text>
              </View>
            </View>

            {/* Notifications */}
            <View style={styles.section}>
              <Text style={styles.sectionLabel}>{Copy.settings.notifications}</Text>
              <View style={styles.card}>
                <View style={styles.statusRow}>
                  <Text style={styles.switchLabel}>{Copy.settings.notifications}</Text>
                  <View style={[
                    styles.statusBadge,
                    notificationState === "granted" ? styles.statusBadgeGood : styles.statusBadgeMuted,
                  ]}>
                    <Text style={[
                      styles.statusBadgeText,
                      notificationState === "granted" ? styles.statusBadgeTextGood : null,
                    ]}>
                      {formatNotificationStatus(notificationState)}
                    </Text>
                  </View>
                </View>
                {!notificationsSupportedInCurrentRuntime() ? (
                  <Text style={styles.bodyText}>{Copy.settings.expoGoNotificationUnsupported}</Text>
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
                  style={[styles.inlineBtn, requestingNotifications ? styles.dim : null]}
                >
                  {requestingNotifications ? (
                    <ActivityIndicator color={C.fg} size="small" />
                  ) : (
                    <Text style={styles.inlineBtnText}>{Copy.settings.requestPermission}</Text>
                  )}
                </PressableScale>
              </View>
            </View>

            {/* App */}
            <View style={styles.section}>
              <Text style={styles.sectionLabel}>{Copy.settings.app}</Text>
              <View style={styles.card}>
                <View style={styles.versionRow}>
                  <Text style={styles.switchLabel}>{Copy.app.versionPrefix}</Text>
                  <Text style={styles.versionText}>{versionLabel}</Text>
                </View>
                <View style={styles.cardDivider} />
                <PressableScale
                  accessibilityRole="button"
                  accessibilityLabel={A11Y.labels.resetOnboarding}
                  accessibilityHint={A11Y.hints.resetOnboarding}
                  onPress={props.onResetOnboarding}
                  haptic="light"
                  style={styles.inlineBtn}
                >
                  <Text style={styles.inlineBtnText}>{Copy.settings.resetOnboarding}</Text>
                </PressableScale>
              </View>
            </View>
          </Animated.View>
        </Animated.ScrollView>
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
    safe: { flex: 1, backgroundColor: C.bg },
    root: { flex: 1, backgroundColor: C.bg },
    topRow: {
      paddingHorizontal: SR.S4,
      paddingTop: SR.S1,
      paddingBottom: SR.S2,
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
    },
    title: {
      fontFamily: fonts.bold,
      fontSize: rf(17),
      color: C.fg,
      letterSpacing: 0.3,
    },
    backBtn: {
      borderWidth: 1,
      borderColor: tokens.dividerSubtle,
      borderRadius: R.pill,
      paddingHorizontal: SR.S3,
      paddingVertical: rs(7),
      backgroundColor: tokens.surfaceRaised,
      minWidth: rs(58),
      minHeight: 40,
      alignItems: "center",
      justifyContent: "center",
    },
    backBtnText: {
      ...Ty.bodyStrong(C),
      color: C.fg,
      fontSize: rf(14),
    },
    rightSpacer: { width: rs(58) },
    scroll: { flex: 1 },
    scrollContent: {
      paddingHorizontal: SR.S4,
      paddingBottom: SR.S5,
      paddingTop: SR.S1,
    },
    section: {
      marginBottom: SR.S3,
    },
    sectionLabel: {
      ...Ty.labelCaps(C),
      color: C.muted,
      marginBottom: rs(6),
      paddingLeft: rs(4),
      letterSpacing: 0.8,
    },
    card: {
      borderWidth: 1,
      borderColor: tokens.dividerSubtle,
      borderRadius: rs(14),
      backgroundColor: tokens.surfaceRaised,
      overflow: "hidden",
      ...tokens.shadowSoft,
    },
    cardDivider: {
      height: 1,
      backgroundColor: tokens.dividerSubtle,
      marginHorizontal: SR.S3,
    },
    // Theme segment
    segmentRow: {
      flexDirection: "row",
    },
    segmentBtn: {
      width: themeSegmentWidth,
      paddingVertical: rs(12),
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: "transparent",
    },
    segmentBtnDivider: {
      borderLeftWidth: 1,
      borderLeftColor: tokens.dividerSubtle,
    },
    segmentBtnActive: {
      backgroundColor: C.fg,
    },
    segmentBtnText: {
      ...Ty.labelCaps(C),
      color: C.muted,
      letterSpacing: 0.5,
    },
    segmentBtnTextActive: {
      color: C.bg,
    },
    // Switch rows
    switchRow: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      paddingHorizontal: SR.S3,
      paddingVertical: rs(13),
      gap: SR.S3,
    },
    switchLabelCol: {
      flex: 1,
      gap: rs(2),
    },
    switchLabel: {
      ...Ty.bodyStrong(C),
      fontSize: rf(14),
    },
    switchMeta: {
      ...Ty.meta(C),
      color: C.muted,
      fontSize: rf(12),
    },
    bodyText: {
      ...Ty.body(C),
      color: tokens.textMuted,
      paddingHorizontal: SR.S3,
      paddingBottom: SR.S3,
      fontSize: rf(13),
      lineHeight: rf(13) * 1.6,
    },
    statusRow: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      paddingHorizontal: SR.S3,
      paddingVertical: rs(13),
    },
    statusBadge: {
      borderRadius: R.pill,
      borderWidth: 1,
      paddingHorizontal: rs(8),
      paddingVertical: rs(3),
    },
    statusBadgeMuted: {
      borderColor: tokens.dividerSubtle,
      backgroundColor: tokens.surface2,
    },
    statusBadgeGood: {
      borderColor: tokens.borderAccent,
      backgroundColor: tokens.surfaceAccent,
    },
    statusBadgeText: {
      ...Ty.labelCaps(C),
      color: C.muted,
      fontSize: rf(11),
      letterSpacing: 0.4,
    },
    statusBadgeTextGood: {
      color: C.fg,
    },
    versionRow: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      paddingHorizontal: SR.S3,
      paddingVertical: rs(13),
    },
    versionText: {
      ...Ty.mono(C),
      color: C.muted,
      fontSize: rf(12),
    },
    inlineBtn: {
      margin: SR.S3,
      marginTop: SR.S2,
      borderWidth: 1,
      borderColor: tokens.dividerSubtle,
      borderRadius: rs(8),
      paddingHorizontal: SR.S3,
      paddingVertical: rs(10),
      backgroundColor: tokens.surface2,
      minHeight: 44,
      alignItems: "center",
      justifyContent: "center",
    },
    inlineBtnText: {
      ...Ty.labelCaps(C),
      color: C.fg,
      letterSpacing: 0.5,
    },
    dim: { opacity: 0.6 },
  });
}
