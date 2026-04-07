import { MaterialIcons } from "@expo/vector-icons";
import React from "react";
import { StyleSheet, Text, View, type StyleProp, type ViewStyle } from "react-native";
import { rf, rs } from "../../styles/scale";
import { SR } from "../../styles/spacing";
import { fonts, type MatrixColors } from "../../styles/theme";
import type { SemanticTokens } from "../../styles/tokens";
import { T } from "../../styles/typography";
import { useAppTheme } from "../../theme/AppThemeContext";

type Props = Readonly<{
  iconName: React.ComponentProps<typeof MaterialIcons>["name"];
  title: string;
  body: string;
  style?: StyleProp<ViewStyle>;
}>;

export function OnboardingRow({
  iconName,
  title,
  body,
  style,
}: Props): React.ReactElement {
  const { colors: C, tokens } = useAppTheme();
  const styles = React.useMemo(() => createStyles(C, tokens), [C, tokens]);

  return (
    <View style={[styles.row, style]}>
      <View style={styles.iconWrap}>
        <MaterialIcons name={iconName} size={rs(22)} color={C.fg} />
      </View>
      <View style={styles.textCol}>
        <Text style={styles.title}>{title}</Text>
        <Text style={styles.body}>{body}</Text>
      </View>
    </View>
  );
}

function createStyles(
  C: MatrixColors,
  tokens: SemanticTokens,
): ReturnType<typeof StyleSheet.create> {
  return StyleSheet.create({
    row: {
      flexDirection: "row",
      alignItems: "flex-start",
      gap: SR.S3,
    },
    iconWrap: {
      width: rs(44),
      height: rs(44),
      borderRadius: rs(12),
      borderWidth: 1,
      borderColor: tokens.borderAccent,
      backgroundColor: tokens.surfaceAccent,
      alignItems: "center",
      justifyContent: "center",
      flexShrink: 0,
      marginTop: rs(2),
    },
    textCol: {
      flex: 1,
      minWidth: 0,
      gap: rs(4),
      paddingTop: rs(2),
    },
    title: {
      ...T.bodyStrong(C),
      lineHeight: rf(14) * 1.4,
    },
    body: {
      ...T.body(C),
      color: tokens.textMuted,
      lineHeight: rf(13) * 1.55,
      fontFamily: fonts.regular,
    },
  });
}
