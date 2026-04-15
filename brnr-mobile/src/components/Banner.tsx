import React from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { Copy } from "../styles/microcopy";
import { rs } from "../styles/scale";
import { SR } from "../styles/spacing";
import { type MatrixColors } from "../styles/theme";
import { T } from "../styles/typography";
import { useAppTheme } from "../theme/AppThemeContext";

type Props = Readonly<{
  kind: "info" | "warn" | "error";
  text: string;
  onDismiss?: () => void;
}>;

export function Banner(props: Props): React.ReactElement {
  const { colors: C } = useAppTheme();
  const styles = React.useMemo(() => createStyles(C), [C]);

  const bg =
    props.kind === "info"
      ? C.panel
      : props.kind === "warn"
        ? C.panel2
        : "rgba(180,35,24,0.14)";
  const fg =
    props.kind === "info"
      ? C.fg
      : props.kind === "warn"
        ? C.fg
        : C.danger;

  return (
    <View
      style={[styles.root, { backgroundColor: bg, borderColor: C.border }]}
    >
      <Text style={[styles.text, { color: fg }]} numberOfLines={2}>
        {props.text}
      </Text>
      {props.onDismiss ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={Copy.components.bannerDismiss}
          onPress={props.onDismiss}
          hitSlop={10}
        >
          <Text style={[styles.dismiss, { color: fg }]}>
            {Copy.components.bannerDismiss}
          </Text>
        </Pressable>
      ) : null}
    </View>
  );
}

function createStyles(C: MatrixColors): ReturnType<typeof StyleSheet.create> {
  return StyleSheet.create({
    root: {
      width: "100%",
      paddingHorizontal: SR.S3,
      paddingVertical: rs(10),
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      borderBottomWidth: 1,
    },
    text: {
      ...T.body(C),
      flex: 1,
      marginRight: SR.S3,
      fontWeight: "700",
    },
    dismiss: {
      ...T.bodyStrong(C),
      textDecorationLine: "underline",
      fontWeight: "800",
      color: C.textPrimary,
    },
  });
}
