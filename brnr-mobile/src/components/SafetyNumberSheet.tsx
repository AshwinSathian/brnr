import React, { useMemo } from "react";
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { Copy } from "../styles/microcopy";
import { rf, rs } from "../styles/scale";
import { SR } from "../styles/spacing";
import { fonts, type MatrixColors } from "../styles/theme";
import { T } from "../styles/typography";
import { useAppTheme } from "../theme/AppThemeContext";
import { BottomSheet } from "./BottomSheet";

type SafetyNumberState =
  | { kind: "loading" }
  | { kind: "unavailable" }
  | { kind: "ok"; number: string }
  | { kind: "changed"; number: string };

type Props = Readonly<{
  visible: boolean;
  onClose: () => void;
  state: SafetyNumberState;
  /** Shown when the number changed: the user compared it and resumes the chat (OQ4). */
  onAcknowledge?: () => void;
}>;

export function SafetyNumberSheet(props: Props): React.ReactElement {
  const { colors: C } = useAppTheme();
  const styles = useMemo(() => createStyles(C), [C]);

  return (
    <BottomSheet visible={props.visible} onClose={props.onClose}>
      <View style={styles.container}>
        <Text style={styles.title}>{Copy.chat.safetyNumberTitle}</Text>

        {props.state.kind === "changed" && (
          <View style={styles.warningBanner}>
            <Text style={styles.warningTitle}>
              {Copy.chat.safetyNumberChanged}
            </Text>
            <Text style={styles.warningBody}>
              {Copy.chat.safetyNumberChangedBody}
            </Text>
          </View>
        )}

        {props.state.kind === "loading" && (
          <View style={styles.placeholder}>
            <ActivityIndicator color={C.ember} />
            <Text style={styles.placeholderText}>
              {Copy.chat.safetyNumberLoading}
            </Text>
          </View>
        )}

        {props.state.kind === "unavailable" && (
          <View style={styles.placeholder}>
            <Text style={[styles.placeholderText, styles.unavailableText]}>
              {Copy.chat.safetyNumberUnavailable}
            </Text>
          </View>
        )}

        {(props.state.kind === "ok" || props.state.kind === "changed") && (
          <>
            <View style={styles.numberCard}>
              {props.state.number.split("\n").map((row, rowIndex) => (
                <View key={rowIndex} style={styles.numberRow}>
                  {row.split(" ").map((group, colIndex) => (
                    <Text key={colIndex} style={styles.numberGroup}>
                      {group}
                    </Text>
                  ))}
                </View>
              ))}
            </View>
            <Text style={styles.body}>{Copy.chat.safetyNumberBody}</Text>
            {props.state.kind === "changed" && props.onAcknowledge && (
              <Pressable
                accessibilityRole="button"
                onPress={props.onAcknowledge}
                style={styles.ackButton}
              >
                <Text style={styles.ackText}>{Copy.chat.safetyNumberAcknowledge}</Text>
              </Pressable>
            )}
          </>
        )}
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
    ackButton: {
      marginTop: SR.S3,
      borderWidth: 1,
      borderColor: C.warning,
      borderRadius: rs(10),
      paddingVertical: SR.S2,
      alignItems: "center",
    },
    ackText: {
      fontFamily: fonts.bold,
      fontSize: rf(14),
      color: C.warning,
    },
    warningBanner: {
      backgroundColor: C.warning + "22",
      borderWidth: 1,
      borderColor: C.warning,
      borderRadius: rs(10),
      padding: SR.S3,
      marginBottom: SR.S3,
    },
    warningTitle: {
      fontFamily: fonts.bold,
      fontSize: rf(13),
      color: C.warning,
      marginBottom: rs(4),
    },
    warningBody: {
      ...T.meta(C),
      color: C.warning,
    },
    numberCard: {
      backgroundColor: C.surface1,
      borderWidth: 1,
      borderColor: C.border1,
      borderRadius: rs(12),
      padding: SR.S4,
      marginBottom: SR.S3,
      gap: rs(10),
    },
    numberRow: {
      flexDirection: "row",
      justifyContent: "space-between",
    },
    numberGroup: {
      fontFamily: fonts.medium,
      fontSize: rf(17),
      letterSpacing: rs(1),
      color: C.indigo,
    },
    body: {
      ...T.meta(C),
      color: C.text2,
      lineHeight: rf(18),
    },
    placeholder: {
      paddingVertical: SR.S5,
      alignItems: "center",
      gap: SR.S2,
    },
    placeholderText: {
      ...T.meta(C),
      color: C.text2,
      textAlign: "center",
    },
    unavailableText: {
      color: C.muted,
    },
  });
}
