import { MaterialIcons } from "@expo/vector-icons";
import React, { useCallback, useMemo } from "react";
import { StyleSheet, Text, View, type StyleProp, type ViewStyle } from "react-native";
import { A11Y } from "../styles/accessibility";
import { IconHitSlop, IconSizes } from "../styles/icons";
import { rf, rs } from "../styles/scale";
import { SR } from "../styles/spacing";
import { R, type MatrixColors } from "../styles/theme";
import { T, TMaxFontMultiplier } from "../styles/typography";
import { useAppTheme } from "../theme/AppThemeContext";
import { feedback } from "../utils/feedback";
import * as Clipboard from "expo-clipboard";
import { PressableScale } from "./PressableScale";

type Props = Readonly<{
  chatId: string;
  title?: string;
  subtitle?: string;
  onCopy?: () => void;
  style?: StyleProp<ViewStyle>;
}>;

// Format 12-char code as "abc · def · ghi · jkl" for scan-reading legibility.
function formatChatId(id: string): string {
  const clean = id.slice(0, 12).toLowerCase();
  if (clean.length < 12) return clean;
  return `${clean.slice(0, 3)} · ${clean.slice(3, 6)} · ${clean.slice(6, 9)} · ${clean.slice(9, 12)}`;
}

export function ChatCodeDisplay({
  chatId,
  title,
  subtitle,
  onCopy,
  style,
}: Props): React.ReactElement {
  const { colors: C, tokens } = useAppTheme();
  const styles = useMemo(() => createStyles(C), [C]);
  const formatted = useMemo(() => formatChatId(chatId), [chatId]);

  const handleCopy = useCallback(async () => {
    feedback.tap();
    await Clipboard.setStringAsync(chatId);
    onCopy?.();
  }, [chatId, onCopy]);

  return (
    <View style={[styles.root, style]}>
      <PressableScale
        accessibilityRole="button"
        accessibilityLabel={A11Y.labels.copyChatId}
        accessibilityHint={A11Y.hints.copyChatId}
        onPress={handleCopy}
        haptic="light"
        hitSlop={IconHitSlop.comfortable}
        style={styles.codeRow}
      >
        <Text
          style={styles.code}
          selectable
          accessibilityLabel={`Chat code: ${chatId}`}
          maxFontSizeMultiplier={TMaxFontMultiplier.monoLg}
        >
          {formatted}
        </Text>
        <MaterialIcons
          name="content-copy"
          size={IconSizes.sm}
          color={C.ember}
          style={styles.copyIcon}
        />
      </PressableScale>

      {title ? (
        <Text style={styles.title} maxFontSizeMultiplier={TMaxFontMultiplier.h3}>
          {title}
        </Text>
      ) : null}
      {subtitle ? (
        <Text style={styles.subtitle}>
          {subtitle}
        </Text>
      ) : null}
    </View>
  );
}

function createStyles(C: MatrixColors): ReturnType<typeof StyleSheet.create> {
  return StyleSheet.create({
    root: {
      alignItems: "center",
      gap: rs(12),
    },
    codeRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: rs(10),
      backgroundColor: C.surface2,
      borderRadius: R.md,
      borderWidth: 1,
      borderColor: C.border1,
      paddingHorizontal: SR.S4,
      paddingVertical: rs(14),
    },
    code: {
      ...T.monoLg(C),
      flex: 1,
      textAlign: "center",
      letterSpacing: 1.4,
    },
    copyIcon: {
      opacity: 0.85,
    },
    title: {
      ...T.h3(C),
      textAlign: "center",
      marginTop: rs(4),
    },
    subtitle: {
      ...T.body(C),
      color: C.text2,
      textAlign: "center",
      maxWidth: rf(260),
    },
  });
}
