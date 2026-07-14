import { MaterialIcons } from "@expo/vector-icons";
import React, { useMemo } from "react";
import { StyleSheet, Text, View } from "react-native";
import { A11Y } from "../styles/accessibility";
import { IconSizes } from "../styles/icons";
import { Copy } from "../styles/microcopy";
import { rf, rs } from "../styles/scale";
import { SR } from "../styles/spacing";
import { fonts, R, type MatrixColors } from "../styles/theme";
import { useAppTheme } from "../theme/AppThemeContext";
import { BottomSheet } from "./BottomSheet";
import { PressableScale } from "./PressableScale";

export type ChatAction = "report" | "disconnect" | "block" | "panicWipe";

type Props = Readonly<{
  visible: boolean;
  onClose: () => void;
  onSelect: (action: ChatAction) => void;
}>;

type RowSpec = Readonly<{
  action: ChatAction;
  icon: React.ComponentProps<typeof MaterialIcons>["name"];
  label: string;
  accessibilityLabel: string;
  accessibilityHint: string;
  danger?: boolean;
}>;

// This BottomSheet-based list replaces the ActionSheetIOS/Alert.alert pattern
// used elsewhere for short 2-3 item menus: Android's Alert.alert silently
// drops any button beyond the first three, which would have dropped either
// Cancel or Panic Wipe once Report + Block were added here.
export function ChatActionsSheet(props: Props): React.ReactElement {
  const { colors: C } = useAppTheme();
  const styles = useMemo(() => createStyles(C), [C]);

  const rows: RowSpec[] = [
    {
      action: "report",
      icon: "flag",
      label: Copy.chat.report,
      accessibilityLabel: A11Y.labels.reportChat,
      accessibilityHint: A11Y.hints.reportChat,
    },
    {
      action: "disconnect",
      icon: "logout",
      label: Copy.chat.disconnect,
      accessibilityLabel: Copy.chat.disconnect,
      accessibilityHint: A11Y.hints.chatActions,
    },
    {
      action: "block",
      icon: "block",
      label: Copy.chat.blockChatAction,
      accessibilityLabel: A11Y.labels.blockChat,
      accessibilityHint: A11Y.hints.blockChat,
      danger: true,
    },
    {
      action: "panicWipe",
      icon: "warning",
      label: Copy.chat.panicWipeChat,
      accessibilityLabel: Copy.chat.panicWipeChat,
      accessibilityHint: A11Y.hints.destructiveConfirm,
      danger: true,
    },
  ];

  return (
    <BottomSheet visible={props.visible} onClose={props.onClose}>
      <View style={styles.container}>
        <Text style={styles.title}>{Copy.chat.chatActionsTitle}</Text>
        {rows.map((row) => (
          <PressableScale
            key={row.action}
            accessibilityRole="button"
            accessibilityLabel={row.accessibilityLabel}
            accessibilityHint={row.accessibilityHint}
            onPress={() => props.onSelect(row.action)}
            haptic={row.danger ? "medium" : "light"}
            style={styles.row}
          >
            <MaterialIcons
              name={row.icon}
              size={IconSizes.md}
              color={row.danger ? C.danger : C.text1}
            />
            <Text style={[styles.rowText, row.danger ? styles.rowTextDanger : null]}>
              {row.label}
            </Text>
          </PressableScale>
        ))}
      </View>
    </BottomSheet>
  );
}

function createStyles(C: MatrixColors): ReturnType<typeof StyleSheet.create> {
  return StyleSheet.create({
    container: {
      paddingTop: SR.S1,
      paddingBottom: SR.S4,
    },
    title: {
      fontFamily: fonts.bold,
      fontSize: rf(20),
      color: C.text1,
      marginBottom: SR.S3,
    },
    row: {
      flexDirection: "row",
      alignItems: "center",
      gap: rs(14),
      minHeight: rs(52),
      paddingHorizontal: SR.S2,
      borderRadius: R.md,
    },
    rowText: {
      fontFamily: fonts.medium,
      fontSize: rf(16),
      color: C.text1,
    },
    rowTextDanger: {
      color: C.danger,
    },
  });
}
