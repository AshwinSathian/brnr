import React from "react";
import { StyleSheet, View, type StyleProp, type ViewStyle } from "react-native";
import { ChatCodeDisplay } from "../../components/ChatCodeDisplay";
import { GradientButton } from "../../components/GradientButton";
import { Copy } from "../../styles/microcopy";
import { rs } from "../../styles/scale";
import { SR } from "../../styles/spacing";
import { type MatrixColors } from "../../styles/theme";
import { T, TMaxFontMultiplier } from "../../styles/typography";
import { Text } from "react-native";
import { useAppTheme } from "../../theme/AppThemeContext";
import { A11Y } from "../../styles/accessibility";

type Props = Readonly<{
  chatId?: string;
  onShareChatId: () => void;
  onCopyChatId?: () => void;
  style?: StyleProp<ViewStyle>;
}>;

export function ChatEmptyState(props: Props): React.ReactElement {
  const { colors: C } = useAppTheme();
  const styles = React.useMemo(() => createStyles(C), [C]);

  return (
    <View style={[styles.root, props.style]}>
      {/* Code block first — the most actionable info. */}
      {props.chatId ? (
        <ChatCodeDisplay
          chatId={props.chatId}
          onCopy={props.onCopyChatId}
          style={styles.codeDisplay}
        />
      ) : null}

      <Text
        style={styles.title}
        maxFontSizeMultiplier={TMaxFontMultiplier.h3}
      >
        {Copy.components.emptyState.title}
      </Text>
      <Text style={styles.subtitle}>
        {Copy.components.emptyState.subtitle}
      </Text>

      <GradientButton
        label={Copy.components.emptyState.share}
        onPress={props.onShareChatId}
        accessibilityLabel={A11Y.labels.shareChatId}
        accessibilityHint={A11Y.hints.shareChatId}
        style={styles.shareBtn}
      />
    </View>
  );
}

function createStyles(C: MatrixColors): ReturnType<typeof StyleSheet.create> {
  return StyleSheet.create({
    root: {
      paddingTop: Math.max(44, rs(44)),
      paddingHorizontal: SR.S4,
      alignItems: "center",
      gap: SR.S3,
    },
    codeDisplay: {
      alignSelf: "stretch",
      marginBottom: rs(4),
    },
    title: {
      ...T.h3(C),
      textAlign: "center",
    },
    subtitle: {
      ...T.meta(C),
      textAlign: "center",
      lineHeight: rs(18),
      maxWidth: 280,
    },
    shareBtn: {
      alignSelf: "stretch",
      marginTop: rs(8),
    },
  });
}
