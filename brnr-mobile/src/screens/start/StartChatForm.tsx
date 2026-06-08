import type { ChatTtlOption } from "@brnr/contracts";
import { CHAT_TTL_OPTIONS } from "@brnr/contracts";
import { MaterialIcons } from "@expo/vector-icons";
import React from "react";
import {
  ActivityIndicator,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { GradientButton } from "../../components/GradientButton";
import { PressableScale } from "../../components/PressableScale";
import type { AvailabilityStatus } from "../../hooks/useChatIdAvailability";
import { A11Y } from "../../styles/accessibility";
import { sx } from "../../styles/compose";
import { Copy } from "../../styles/microcopy";
import { rf, rs } from "../../styles/scale";
import { SR } from "../../styles/spacing";
import { fonts, R, type MatrixColors } from "../../styles/theme";
import type { SemanticTokens } from "../../styles/tokens";
import { T } from "../../styles/typography";
import { useAppTheme } from "../../theme/AppThemeContext";

type Props = Readonly<{
  chatId: string;
  touched: boolean;
  hasInput: boolean;
  isValid: boolean;
  availabilityStatus: AvailabilityStatus;
  actionsDisabled: boolean;
  joinDisabled: boolean;
  createDisabled: boolean;
  showPasteAffordance: boolean;
  statusText?: string;
  randomChatAvailable: boolean;
  selectedTtl: ChatTtlOption;
  onPasteChatId: () => void;
  onChatIdChange: (value: string) => void;
  onJoin: () => void;
  onCreate: () => void;
  onTtlChange: (ttl: ChatTtlOption) => void;
  onRandomChat?: () => void;
}>;

function getConnectLabel(
  status: AvailabilityStatus,
  actionsDisabled: boolean,
): string {
  if (actionsDisabled) return Copy.status.initializing;
  if (status === "full") return Copy.customCode.connectFull;
  if (status === "open") return Copy.customCode.connectStart;
  return Copy.actions.joinChat;
}

const TTL_LABELS: Record<ChatTtlOption, string> = {
  "1h": Copy.start.ttlOption1h,
  "4h": Copy.start.ttlOption4h,
  "24h": Copy.start.ttlOption24h,
  session: Copy.start.ttlOptionSession,
};

export function StartChatForm(props: Props): React.ReactElement {
  const { colors: C, tokens } = useAppTheme();
  const styles = React.useMemo(() => createStyles(C, tokens), [C, tokens]);
  const [isInputFocused, setIsInputFocused] = React.useState(false);

  const isInputInvalid = props.touched && props.hasInput && !props.isValid;
  const showAvailability =
    props.hasInput && props.isValid && props.availabilityStatus !== "idle" && !props.actionsDisabled;
  const showValidationError =
    props.touched && props.hasInput && !props.isValid && !props.actionsDisabled;

  const connectLabel = getConnectLabel(
    props.availabilityStatus,
    props.actionsDisabled,
  );

  return (
    <>
      <GradientButton
        label={Copy.actions.startNewChat}
        onPress={props.onCreate}
        disabled={props.createDisabled}
        accessibilityLabel={A11Y.labels.startNewChat}
        accessibilityHint={A11Y.hints.startNewChat}
      />

      <View style={styles.ttlRow}>
        <Text style={styles.ttlLabel}>{Copy.start.ttlLabel}</Text>
        <View style={styles.ttlPills}>
          {CHAT_TTL_OPTIONS.map((opt) => {
            const active = props.selectedTtl === opt;
            return (
              <PressableScale
                key={opt}
                accessibilityRole="button"
                accessibilityState={{ selected: active }}
                accessibilityLabel={TTL_LABELS[opt]}
                onPress={() => props.onTtlChange(opt)}
                disabled={props.actionsDisabled}
                haptic="light"
                style={sx(
                  styles.ttlPill,
                  active ? styles.ttlPillActive : null,
                  props.actionsDisabled ? styles.ttlPillDisabled : null,
                )}
              >
                <Text style={sx(styles.ttlPillText, active ? styles.ttlPillTextActive : null)}>
                  {TTL_LABELS[opt]}
                </Text>
              </PressableScale>
            );
          })}
        </View>
        {props.selectedTtl === "session" ? (
          <Text style={styles.ttlHint}>{Copy.start.ttlSessionHint}</Text>
        ) : null}
      </View>

      {props.randomChatAvailable && props.onRandomChat ? (
        <PressableScale
          accessibilityRole="button"
          accessibilityLabel={Copy.randomChat.buttonLabel}
          onPress={props.onRandomChat}
          disabled={props.actionsDisabled}
          haptic="light"
          sound="tap"
          style={sx(styles.randomBtn, props.actionsDisabled ? styles.btnDisabled : null)}
        >
          <MaterialIcons name="shuffle" size={rs(16)} color={C.ember} style={styles.randomBtnIcon} />
          <Text style={styles.randomBtnText}>{Copy.randomChat.buttonLabel}</Text>
        </PressableScale>
      ) : null}

      <View style={styles.dividerRow}>
        <View style={styles.dividerLine} />
        <Text style={styles.dividerLabel}>{Copy.start.orJoinWithCode}</Text>
        <View style={styles.dividerLine} />
      </View>

      <TextInput
        value={props.chatId}
        onChangeText={(t) => props.onChatIdChange(t)}
        placeholder={Copy.start.chatIdPlaceholder}
        accessibilityLabel={A11Y.labels.chatIdInput}
        accessibilityHint={A11Y.hints.chatIdInput}
        placeholderTextColor={C.muted}
        autoCapitalize="none"
        autoCorrect={false}
        autoComplete="off"
        editable={!props.actionsDisabled}
        onFocus={() => setIsInputFocused(true)}
        onBlur={() => setIsInputFocused(false)}
        style={sx(
          styles.input,
          isInputFocused ? styles.inputFocused : null,
          isInputInvalid ? styles.inputBad : null,
          props.actionsDisabled ? styles.inputDisabled : null,
        )}
      />

      {props.showPasteAffordance && !props.actionsDisabled ? (
        <PressableScale
          accessibilityRole="button"
          accessibilityLabel={A11Y.labels.pasteChatId}
          accessibilityHint={A11Y.hints.pasteChatId}
          onPress={props.onPasteChatId}
          haptic="light"
          style={styles.pasteChip}
        >
          <Text style={styles.pasteChipText}>{Copy.actions.paste}</Text>
        </PressableScale>
      ) : null}

      {showAvailability ? (
        <AvailabilityRow status={props.availabilityStatus} styles={styles} C={C} />
      ) : showValidationError ? (
        <Text style={sx(styles.validationHint, styles.validationHintBad)}>
          {Copy.start.chatIdInvalidHint}
        </Text>
      ) : (
        <View style={styles.validationSpacer} />
      )}

      <PressableScale
        accessibilityRole="button"
        accessibilityLabel={A11Y.labels.joinChat}
        accessibilityHint={A11Y.hints.joinChat}
        onPress={props.onJoin}
        disabled={props.joinDisabled}
        haptic="light"
        sound="tap"
        style={sx(styles.joinBtn, props.joinDisabled ? styles.joinBtnDisabled : null)}
      >
        <Text
          style={sx(
            styles.joinBtnText,
            props.joinDisabled ? styles.joinBtnTextDisabled : null,
          )}
        >
          {connectLabel}
        </Text>
      </PressableScale>

      {props.statusText && !props.actionsDisabled ? (
        <Text style={styles.note}>{props.statusText}</Text>
      ) : null}

      {!props.randomChatAvailable && !props.actionsDisabled ? (
        <Text style={styles.randomHint}>{Copy.randomChat.notOptedInHint}</Text>
      ) : null}
    </>
  );
}

const STATUS_DOT_COLORS: Record<
  Exclude<AvailabilityStatus, "idle" | "checking">,
  string
> = {
  open: "#22C55E",    // green-500
  waiting: "#F59E0B", // amber-500
  full: "#EF4444",    // red-500
  error: "#6B7280",   // gray-500
};

function AvailabilityRow({
  status,
  styles,
  C,
}: {
  status: AvailabilityStatus;
  styles: ReturnType<typeof createStyles>;
  C: MatrixColors;
}): React.ReactElement | null {
  if (status === "idle") return null;

  const label =
    status === "checking" ? Copy.customCode.statusChecking
    : status === "open"   ? Copy.customCode.statusOpen
    : status === "waiting" ? Copy.customCode.statusWaiting
    : status === "full"    ? Copy.customCode.statusFull
    :                        Copy.customCode.statusError;

  const textColor =
    status === "open"    ? "#22C55E"
    : status === "waiting" ? "#F59E0B"
    : status === "full"    ? "#EF4444"
    :                        C.muted;

  return (
    <View style={styles.availabilityRow}>
      {status === "checking" ? (
        <ActivityIndicator size="small" color={C.muted} />
      ) : (
        <View
          style={[
            styles.availabilityDot,
            { backgroundColor: STATUS_DOT_COLORS[status] },
          ]}
        />
      )}
      <Text style={[styles.availabilityText, { color: textColor }]}>
        {label}
      </Text>
    </View>
  );
}

function createStyles(
  C: MatrixColors,
  tokens: SemanticTokens,
): ReturnType<typeof StyleSheet.create> {
  return StyleSheet.create({
    ttlRow: {
      marginTop: rs(10),
      marginBottom: SR.S1,
      gap: rs(8),
    },
    ttlLabel: {
      ...T.meta(C),
      color: C.muted,
      fontSize: rf(11),
      fontFamily: fonts.medium,
      letterSpacing: 0.3,
    },
    ttlPills: {
      flexDirection: "row",
      gap: rs(6),
      flexWrap: "wrap",
    },
    ttlPill: {
      paddingHorizontal: rs(12),
      paddingVertical: rs(6),
      borderRadius: R.pill,
      borderWidth: 1,
      borderColor: tokens.dividerSubtle,
      backgroundColor: tokens.surface1,
    },
    ttlPillActive: {
      borderColor: C.ember,
      backgroundColor: tokens.surfaceAccent,
    },
    ttlPillDisabled: {
      opacity: 0.5,
    },
    ttlPillText: {
      ...T.labelCaps(C),
      fontSize: rf(11),
      color: C.muted,
      fontFamily: fonts.semibold,
    },
    ttlPillTextActive: {
      color: C.ember,
    },
    ttlHint: {
      ...T.meta(C),
      color: C.muted,
      fontSize: rf(10),
      fontFamily: fonts.regular,
      fontStyle: "italic",
    },
    dividerRow: {
      flexDirection: "row",
      alignItems: "center",
      marginVertical: SR.S4,
      gap: SR.S3,
    },
    dividerLine: {
      flex: 1,
      height: 1,
      backgroundColor: tokens.dividerSubtle,
    },
    dividerLabel: {
      ...T.meta(C),
      color: C.muted,
      letterSpacing: 0.4,
      fontSize: rf(11),
      fontFamily: fonts.medium,
    },
    input: {
      fontFamily: fonts.semibold,
      fontSize: rf(18),
      letterSpacing: 3,
      borderWidth: 1,
      borderColor: tokens.dividerSubtle,
      borderRadius: R.xl,
      paddingHorizontal: SR.S4,
      paddingVertical: rs(14),
      marginBottom: SR.S1,
      backgroundColor: tokens.surfaceRaised,
      color: C.textPrimary,
      textAlign: "center",
      textTransform: "uppercase",
    },
    inputFocused: {
      borderColor: C.ember,
      ...tokens.shadowAccent,
    },
    inputBad: { borderColor: C.danger },
    inputDisabled: { opacity: 0.65 },
    pasteChip: {
      minHeight: 40,
      alignSelf: "center",
      alignItems: "center",
      justifyContent: "center",
      borderWidth: 1,
      borderColor: tokens.dividerSubtle,
      borderRadius: R.pill,
      backgroundColor: tokens.surface2,
      paddingHorizontal: SR.S3,
      marginBottom: SR.S1,
    },
    pasteChipText: {
      ...T.labelCaps(C),
      color: C.fg,
    },
    availabilityRow: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: rs(6),
      marginBottom: SR.S3,
      minHeight: rs(20),
    },
    availabilityDot: {
      width: rs(7),
      height: rs(7),
      borderRadius: rs(4),
    },
    availabilityText: {
      ...T.meta(C),
      fontSize: rf(12),
      fontFamily: fonts.medium,
    },
    validationHint: {
      ...T.meta(C),
      marginBottom: SR.S3,
      textAlign: "center",
    },
    validationHintBad: { color: C.danger },
    validationSpacer: { height: rs(20) + SR.S3 },
    joinBtn: {
      minHeight: rs(52),
      backgroundColor: tokens.surfaceRaised,
      borderWidth: 1,
      borderColor: tokens.dividerSubtle,
      borderRadius: R.md,
      alignItems: "center",
      justifyContent: "center",
    },
    joinBtnDisabled: {
      opacity: 0.45,
    },
    joinBtnText: {
      ...T.button(C),
      color: C.fg,
      includeFontPadding: false,
    },
    joinBtnTextDisabled: { color: C.muted },
    btnDisabled: { opacity: 0.5 },
    note: {
      ...T.meta(C),
      marginTop: SR.S4,
      textAlign: "center",
    },
    randomBtn: {
      minHeight: rs(52),
      marginTop: SR.S3,
      backgroundColor: tokens.surfaceAccent,
      borderWidth: 1,
      borderColor: tokens.borderAccent,
      borderRadius: R.lg,
      alignItems: "center",
      justifyContent: "center",
      flexDirection: "row",
      gap: rs(6),
    },
    randomBtnIcon: {
      opacity: 0.9,
    },
    randomBtnText: {
      ...T.button(C),
      color: C.ember,
      fontFamily: fonts.semibold,
      includeFontPadding: false,
    },
    randomHint: {
      ...T.meta(C),
      color: C.muted,
      marginTop: SR.S4,
      textAlign: "center",
      fontSize: rf(12),
      lineHeight: rf(12) * 1.6,
    },
  });
}
