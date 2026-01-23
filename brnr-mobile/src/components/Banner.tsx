import React from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";

type Props = Readonly<{
  kind: "info" | "warn" | "error";
  text: string;
  onDismiss?: () => void;
}>;

export function Banner(props: Props): React.ReactElement {
  const bg =
    props.kind === "info"
      ? THEME.infoBg
      : props.kind === "warn"
        ? THEME.warnBg
        : THEME.errorBg;
  const fg =
    props.kind === "info"
      ? THEME.infoFg
      : props.kind === "warn"
        ? THEME.warnFg
        : THEME.errorFg;

  return (
    <View
      style={[styles.root, { backgroundColor: bg, borderColor: THEME.border }]}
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

const THEME = {
  border: "#173A14",
  infoBg: "#071007",
  infoFg: "#B6FF00",
  warnBg: "#0F0B00",
  warnFg: "#B6FF00",
  errorBg: "#160000",
  errorFg: "#FF3B30",
} as const;

const styles = StyleSheet.create({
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
  },
});
