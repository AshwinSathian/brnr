import React, { useMemo } from "react";
import { StyleSheet, Text, View, type StyleProp, type ViewStyle } from "react-native";
import { Copy } from "../styles/microcopy";
import { rf, rs } from "../styles/scale";
import { R, type MatrixColors } from "../styles/theme";
import type { SemanticTokens } from "../styles/tokens";
import { T } from "../styles/typography";
import { useAppTheme } from "../theme/AppThemeContext";
import { AnimatedLockIcon, type LockState } from "./AnimatedLockIcon";

export type SecurePillVariant = "secured" | "unverified" | "verifying";

type Props = Readonly<{
  variant: SecurePillVariant;
  style?: StyleProp<ViewStyle>;
}>;

const VARIANT_LABELS: Record<SecurePillVariant, string> = {
  secured:    Copy.components.securePill.secured,
  unverified: Copy.components.securePill.unverified,
  verifying:  Copy.components.securePill.verifying,
};

const LOCK_STATE_MAP: Record<SecurePillVariant, LockState> = {
  secured:    "locked",
  unverified: "unlocked",
  verifying:  "verifying",
};

export function SecureSessionPill({ variant, style }: Props): React.ReactElement {
  const { colors: C, tokens } = useAppTheme();
  const styles = useMemo(() => createStyles(C, tokens), [C, tokens]);

  const pillStyle = variant === "secured"    ? styles.secured
    : variant === "unverified" ? styles.unverified
    : styles.verifying;

  const textColor = variant === "secured"    ? C.indigo
    : variant === "unverified" ? C.warning
    : C.text3;

  return (
    <View
      style={[styles.pill, pillStyle, style]}
      accessibilityLiveRegion="assertive"
      accessibilityRole="text"
      accessibilityLabel={`Session status: ${VARIANT_LABELS[variant]}`}
    >
      <AnimatedLockIcon
        state={LOCK_STATE_MAP[variant]}
        size={rs(13)}
        style={styles.icon}
      />
      <Text
        style={[styles.label, { color: textColor }]}
        maxFontSizeMultiplier={1.3}
        numberOfLines={1}
      >
        {VARIANT_LABELS[variant]}
      </Text>
    </View>
  );
}

function createStyles(
  C: MatrixColors,
  tokens: SemanticTokens,
): ReturnType<typeof StyleSheet.create> {
  return StyleSheet.create({
    pill: {
      flexDirection: "row",
      alignItems: "center",
      gap: rs(4),
      paddingHorizontal: rs(8),
      paddingVertical: rs(4),
      borderRadius: R.pill,
      borderWidth: 1,
    },
    secured: {
      backgroundColor: tokens.securitySurface,
      borderColor: tokens.securityBorder,
    },
    unverified: {
      backgroundColor: `rgba(255, 159, 10, 0.10)`,
      borderColor: `rgba(255, 159, 10, 0.28)`,
    },
    verifying: {
      backgroundColor: C.surface2,
      borderColor: C.border1,
    },
    icon: {
      width: rs(14),
      height: rs(14),
    },
    label: {
      ...T.labelCaps(C),
      fontSize: rf(10),
      letterSpacing: 0.5,
    },
  });
}
