import { MaterialIcons } from "@expo/vector-icons";
import React from "react";
import { StyleSheet, Text, View } from "react-native";
import { PressableScale } from "../../components/PressableScale";
import { IconHitSlop, IconSizes } from "../../styles/icons";
import { Copy } from "../../styles/microcopy";
import { S } from "../../styles/spacing";
import { fonts, type MatrixColors } from "../../styles/theme";
import { T } from "../../styles/typography";
import { useAppTheme } from "../../theme/AppThemeContext";

type Props = Readonly<{
  onCopyChatId: () => void;
  onShareChatId: () => void;
}>;

export function ChatEmptyState(props: Props): React.ReactElement {
  const { colors: C } = useAppTheme();
  const styles = React.useMemo(() => createStyles(C), [C]);

  return (
    <View style={styles.empty}>
      <Text style={styles.emptyTitle}>Nothing here yet.</Text>
      <Text style={styles.emptySub}>
        This room is ephemeral. Messages disappear after a short time.
      </Text>

      <Text style={styles.emptyHint}>Share your Chat ID with someone you trust to start.</Text>

      <View style={styles.actionsRow}>
        <PressableScale
          accessibilityRole="button"
          accessibilityLabel="Copy chat ID"
          accessibilityHint="Copies this chat ID to your clipboard."
          onPress={props.onCopyChatId}
          hitSlop={IconHitSlop.compact}
          style={styles.actionChip}
        >
          <MaterialIcons name="content-copy" size={IconSizes.sm} color={C.fg} />
          <Text style={styles.actionText}>{Copy.actions.copyChatId}</Text>
        </PressableScale>

        <PressableScale
          accessibilityRole="button"
          accessibilityLabel="Share chat ID"
          onPress={props.onShareChatId}
          hitSlop={IconHitSlop.compact}
          style={styles.actionChip}
        >
          <MaterialIcons name="share" size={IconSizes.sm} color={C.fg} />
          <Text style={styles.actionText}>{Copy.actions.share}</Text>
        </PressableScale>
      </View>
    </View>
  );
}

function createStyles(C: MatrixColors): ReturnType<typeof StyleSheet.create> {
  return StyleSheet.create({
    empty: {
      paddingTop: 44,
      paddingHorizontal: S.S4,
      alignItems: "center",
      gap: S.S2,
    },
    emptyTitle: {
      ...T.h3(C),
      fontSize: 18,
      textAlign: "center",
    },
    emptySub: {
      ...T.meta(C),
      textAlign: "center",
      lineHeight: 18,
      maxWidth: 320,
    },
    emptyHint: {
      ...T.labelCaps(C),
      color: C.muted,
      textAlign: "center",
      fontSize: 11,
      letterSpacing: 0.6,
      marginTop: S.S1,
    },
    actionsRow: {
      marginTop: S.S3,
      flexDirection: "row",
      alignItems: "center",
      gap: S.S2,
      flexWrap: "wrap",
      justifyContent: "center",
    },
    actionChip: {
      minHeight: 44,
      borderRadius: 999,
      borderWidth: 1,
      borderColor: C.border,
      backgroundColor: C.panel,
      flexDirection: "row",
      alignItems: "center",
      gap: S.S1,
      paddingHorizontal: S.S3,
      paddingVertical: 6,
    },
    actionText: {
      ...T.labelCaps(C),
      fontSize: 11,
      color: C.fg,
      fontFamily: fonts.semibold,
    },
  });
}
