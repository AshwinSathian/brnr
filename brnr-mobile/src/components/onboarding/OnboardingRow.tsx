import { MaterialIcons } from "@expo/vector-icons";
import React from "react";
import { StyleSheet, Text, View } from "react-native";
import { IconSizes } from "../../styles/icons";
import { S } from "../../styles/spacing";
import { type MatrixColors } from "../../styles/theme";
import { T } from "../../styles/typography";
import { useAppTheme } from "../../theme/AppThemeContext";

type Props = Readonly<{
  iconName: React.ComponentProps<typeof MaterialIcons>["name"];
  title: string;
  body: string;
}>;

export function OnboardingRow({
  iconName,
  title,
  body,
}: Props): React.ReactElement {
  const { colors: C } = useAppTheme();
  const styles = React.useMemo(() => createStyles(C), [C]);

  return (
    <View style={styles.row}>
      <View style={styles.iconWrap}>
        <MaterialIcons name={iconName} size={IconSizes.sm} color={C.fg} />
      </View>

      <View style={styles.textCol}>
        <Text style={styles.title}>{title}</Text>
        <Text style={styles.body}>{body}</Text>
      </View>
    </View>
  );
}

function createStyles(C: MatrixColors): ReturnType<typeof StyleSheet.create> {
  return StyleSheet.create({
    row: {
      flexDirection: "row",
      alignItems: "flex-start",
      gap: S.S3,
      paddingVertical: S.S1,
    },
    iconWrap: {
      width: 30,
      height: 30,
      borderRadius: 999,
      borderWidth: 1,
      borderColor: C.border,
      backgroundColor: C.panel2,
      alignItems: "center",
      justifyContent: "center",
      marginTop: 1,
    },
    textCol: {
      flex: 1,
      gap: 2,
    },
    title: {
      ...T.bodyStrong(C),
    },
    body: {
      ...T.body(C),
      opacity: 0.92,
    },
  });
}
