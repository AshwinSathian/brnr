import { MaterialIcons } from "@expo/vector-icons";
import React from "react";
import { StyleSheet, Text, View } from "react-native";
import { PressableScale } from "../../components/PressableScale";
import { StatusPill } from "../../components/StatusPill";
import { fonts, type MatrixColors } from "../../styles/theme";
import type { ConnectionStatus } from "../../state/session";
import { useAppTheme } from "../../theme/AppThemeContext";

type Props = Readonly<{
  status: ConnectionStatus;
  onCopy: () => void;
  onSettings: () => void;
  onPanic: () => void;
  onDisconnect: () => void;
}>;

export function ChatHeader(props: Props): React.ReactElement {
  const { colors: C } = useAppTheme();
  const styles = React.useMemo(() => createStyles(C), [C]);

  return (
    <View style={styles.header}>
      <View style={styles.headerLeft}>
        <Text style={styles.h1}>BRNR</Text>
        <StatusPill status={props.status} />
      </View>

      <View style={styles.headerActions}>
        <PressableScale
          accessibilityLabel="Open settings"
          accessibilityRole="button"
          onPress={props.onSettings}
          style={styles.headerIconBtn}
        >
          <MaterialIcons name="settings" size={20} style={styles.copyText} />
        </PressableScale>

        <PressableScale
          accessibilityRole="button"
          onPress={props.onCopy}
          style={styles.headerIconBtn}
        >
          <MaterialIcons name="content-copy" size={20} style={styles.copyText} />
        </PressableScale>

        <PressableScale
          accessibilityRole="button"
          onPress={props.onPanic}
          style={[styles.headerIconBtn, styles.panicBtn]}
        >
          <MaterialIcons
            name="power-settings-new"
            size={20}
            style={styles.panicText}
          />
        </PressableScale>

        <PressableScale
          accessibilityRole="button"
          onPress={props.onDisconnect}
          style={styles.headerIconBtn}
        >
          <MaterialIcons name="logout" size={20} style={styles.discText} />
        </PressableScale>
      </View>
    </View>
  );
}

function createStyles(C: MatrixColors): ReturnType<typeof StyleSheet.create> {
  return StyleSheet.create({
    header: {
      paddingHorizontal: 12,
      paddingTop: 8,
      paddingBottom: 10,
      borderBottomWidth: 1,
      borderBottomColor: C.border,
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      gap: 10,
      backgroundColor: C.bg,
      fontFamily: fonts.regular,
    },
    headerLeft: {
      flexDirection: "row",
      alignItems: "center",
      gap: 2,
      minWidth: 0,
    },
    headerActions: {
      flexDirection: "row",
      alignItems: "center",
      gap: 5,
    },
    headerIconBtn: {
      width: 40,
      height: 40,
      borderRadius: 999,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: C.bg,
    },
    copyText: { color: C.fg, fontWeight: "900" },
    panicBtn: {
      backgroundColor: C.bg,
    },
    panicText: { fontWeight: "900", color: C.danger },
    discText: { color: C.fg, fontWeight: "900" },
    h1: {
      fontSize: 16,
      fontWeight: "600",
      color: C.fg,
      letterSpacing: 2,
      fontFamily: fonts.semibold,
    },
  });
}
