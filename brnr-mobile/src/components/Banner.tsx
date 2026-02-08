import React from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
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
        <Pressable onPress={props.onDismiss} hitSlop={10}>
          <Text style={[styles.dismiss, { color: fg }]}>Dismiss</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

function createStyles(C: { fg: string }): ReturnType<typeof StyleSheet.create> {
  return StyleSheet.create({
    root: {
      width: "100%",
      paddingHorizontal: 12,
      paddingVertical: 10,
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      borderBottomWidth: 1,
    },
    text: {
      flex: 1,
      fontSize: 13,
      marginRight: 12,
      fontWeight: "700",
    },
    dismiss: {
      fontSize: 13,
      textDecorationLine: "underline",
      fontWeight: "800",
      color: C.fg,
    },
  });
}
