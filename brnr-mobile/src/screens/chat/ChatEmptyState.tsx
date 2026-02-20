import { MaterialIcons } from "@expo/vector-icons";
import React from "react";
import { StyleSheet, Text, View } from "react-native";
import { PressableScale } from "../../components/PressableScale";
import { A11Y } from "../../styles/accessibility";
import { IconHitSlop, IconSizes } from "../../styles/icons";
import { Copy } from "../../styles/microcopy";
import { rf, rlh, rs } from "../../styles/scale";
import { SR } from "../../styles/spacing";
import { R, fonts, type MatrixColors } from "../../styles/theme";
import { T } from "../../styles/typography";
import { useAppTheme } from "../../theme/AppThemeContext";

type Props = Readonly<{
  onShareChatId: () => void;
}>;

export function ChatEmptyState(props: Props): React.ReactElement {
  const { colors: C } = useAppTheme();
  const styles = React.useMemo(() => createStyles(C), [C]);

  return (
    <View style={styles.empty}>
      <Text style={styles.emptyTitle}>{Copy.components.emptyState.title}</Text>
      <Text style={styles.emptySub}>{Copy.components.emptyState.subtitle}</Text>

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
          <Text style={styles.actionText}>{Copy.components.emptyState.share}</Text>
        </PressableScale>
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
      maxWidth: 320,
    },
    emptyHint: {
      ...T.labelCaps(C),
      color: C.muted,
      textAlign: "center",
      fontSize: rf(11),
      letterSpacing: 0.6,
      marginTop: SR.S1,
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
      borderColor: C.border,
      backgroundColor: C.panel,
      flexDirection: "row",
      alignItems: "center",
      gap: SR.S1,
      paddingHorizontal: SR.S3,
      paddingVertical: rs(6),
    },
    primaryActionChip: {
      minWidth: rs(136),
      justifyContent: "center",
    },
    actionText: {
      ...T.labelCaps(C),
      fontSize: rf(11),
      color: C.fg,
      fontFamily: fonts.semibold,
    },
  });
}
