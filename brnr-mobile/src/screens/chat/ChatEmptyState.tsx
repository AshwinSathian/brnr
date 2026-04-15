import { MaterialIcons } from "@expo/vector-icons";
import React from "react";
import { StyleSheet, Text, View } from "react-native";
import { PressableScale } from "../../components/PressableScale";
import { A11Y } from "../../styles/accessibility";
import { IconHitSlop, IconSizes } from "../../styles/icons";
import { Copy } from "../../styles/microcopy";
import { rf, rlh, rs } from "../../styles/scale";
import { SR } from "../../styles/spacing";
import { fonts, R, type MatrixColors } from "../../styles/theme";
import { T } from "../../styles/typography";
import { useAppTheme } from "../../theme/AppThemeContext";

type Props = Readonly<{
  chatId?: string;
  onShareChatId: () => void;
  onCopyChatId?: () => void;
}>;

export function ChatEmptyState(props: Props): React.ReactElement {
  const { colors: C } = useAppTheme();
  const styles = React.useMemo(() => createStyles(C), [C]);

  return (
    <View style={styles.empty}>
      <Text style={styles.emptyTitle}>{Copy.components.emptyState.title}</Text>
      <Text style={styles.emptySub}>{Copy.components.emptyState.subtitle}</Text>

      {props.chatId ? (
        <View style={styles.chatIdBlock}>
          <Text style={styles.chatIdLabel}>
            {Copy.components.emptyState.chatCodeLabel}
          </Text>
          <Text style={styles.chatIdValue}>{props.chatId.toUpperCase()}</Text>
        </View>
      ) : null}

      <View style={styles.actionsRow}>
        <PressableScale
          accessibilityRole="button"
          accessibilityLabel={A11Y.labels.shareChatId}
          accessibilityHint={A11Y.hints.shareChatId}
          onPress={props.onShareChatId}
          haptic="light"
          hitSlop={IconHitSlop.compact}
          style={[styles.actionChip, styles.primaryActionChip]}
        >
          <MaterialIcons name="share" size={IconSizes.sm} color={C.fg} />
          <Text style={styles.actionText}>
            {Copy.components.emptyState.share}
          </Text>
        </PressableScale>

        {props.onCopyChatId ? (
          <PressableScale
            accessibilityRole="button"
            accessibilityLabel={A11Y.labels.copyChatId}
            accessibilityHint={A11Y.hints.copyChatId}
            onPress={props.onCopyChatId}
            haptic="light"
            hitSlop={IconHitSlop.compact}
            style={[styles.actionChip, styles.secondaryActionChip]}
          >
            <MaterialIcons
              name="content-copy"
              size={IconSizes.sm}
              color={C.muted}
            />
            <Text style={[styles.actionText, styles.secondaryActionText]}>
              {Copy.components.emptyState.copyCode}
            </Text>
          </PressableScale>
        ) : null}
      </View>
    </View>
  );
}

function createStyles(C: MatrixColors): ReturnType<typeof StyleSheet.create> {
  return StyleSheet.create({
    empty: {
      paddingTop: Math.max(44, rs(44)),
      paddingHorizontal: SR.S4,
      alignItems: "center",
      gap: SR.S2,
    },
    emptyTitle: {
      ...T.h3(C),
      textAlign: "center",
    },
    emptySub: {
      ...T.meta(C),
      textAlign: "center",
      lineHeight: rlh(12, 18),
      maxWidth: 300,
    },
    chatIdBlock: {
      marginTop: SR.S3,
      alignSelf: "stretch",
      alignItems: "center",
      gap: rs(4),
    },
    chatIdLabel: {
      ...T.labelCaps(C),
      color: C.muted,
      fontSize: rf(10),
      letterSpacing: 0.6,
      textTransform: "uppercase",
    },
    chatIdValue: {
      ...T.mono(C),
      fontSize: rf(15),
      color: C.fg,
      letterSpacing: 3,
      // Trim trailing letterSpacing so the string centers visually, not metrically
      marginRight: -3,
      marginTop: 5,
      textAlign: "center",
    },
    actionsRow: {
      marginTop: SR.S3,
      flexDirection: "row",
      alignItems: "center",
      gap: SR.S2,
      flexWrap: "wrap",
      justifyContent: "center",
    },
    actionChip: {
      minHeight: 44,
      borderRadius: R.pill,
      borderWidth: 1,
      flexDirection: "row",
      alignItems: "center",
      gap: SR.S1,
      paddingHorizontal: SR.S3,
      paddingVertical: rs(6),
    },
    primaryActionChip: {
      borderColor: C.border,
      backgroundColor: C.panel,
      minWidth: rs(120),
      justifyContent: "center",
    },
    secondaryActionChip: {
      borderColor: C.border,
      backgroundColor: "transparent",
    },
    actionText: {
      ...T.labelCaps(C),
      fontSize: rf(11),
      color: C.fg,
      fontFamily: fonts.semibold,
    },
    secondaryActionText: {
      color: C.muted,
    },
  });
}
