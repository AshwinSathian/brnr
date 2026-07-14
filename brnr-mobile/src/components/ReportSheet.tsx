import type { ReportCategory } from "@brnr/contracts";
import { REPORT_CATEGORIES, REPORT_NOTE_MAX_LEN } from "@brnr/contracts";
import React, { useEffect, useMemo, useState } from "react";
import { ActivityIndicator, StyleSheet, Text, TextInput, View } from "react-native";
import type { ReportPreviewMessage } from "../hooks/useChatSession";
import { A11Y } from "../styles/accessibility";
import { Copy } from "../styles/microcopy";
import { rf, rs } from "../styles/scale";
import { SR } from "../styles/spacing";
import { fonts, R, type MatrixColors } from "../styles/theme";
import { T } from "../styles/typography";
import { useAppTheme } from "../theme/AppThemeContext";
import { BottomSheet } from "./BottomSheet";
import { PressableScale } from "./PressableScale";

type Props = Readonly<{
  visible: boolean;
  onClose: () => void;
  messages: ReadonlyArray<ReportPreviewMessage>;
  submitting: boolean;
  onSubmit: (input: { category: ReportCategory; note?: string }) => void;
}>;

const CATEGORY_LABELS: Record<ReportCategory, string> = {
  SPAM: Copy.chat.reportCategorySpam,
  THREATENING: Copy.chat.reportCategoryThreatening,
  INAPPROPRIATE: Copy.chat.reportCategoryInappropriate,
  OTHER: Copy.chat.reportCategoryOther,
};

function formatTimestamp(iso: string): string {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return iso;
  return new Date(ms).toLocaleString();
}

export function ReportSheet(props: Props): React.ReactElement {
  const { colors: C } = useAppTheme();
  const styles = useMemo(() => createStyles(C), [C]);

  const [category, setCategory] = useState<ReportCategory>(REPORT_CATEGORIES[0]);
  const [note, setNote] = useState("");

  useEffect(() => {
    if (!props.visible) return;
    setCategory(REPORT_CATEGORIES[0]);
    setNote("");
  }, [props.visible]);

  const hasMessages = props.messages.length > 0;
  const canSubmit = hasMessages && !props.submitting;

  return (
    <BottomSheet visible={props.visible} onClose={props.onClose}>
      <View style={styles.container}>
        <Text style={styles.title}>{Copy.chat.reportTitle}</Text>

        <Text style={styles.sectionLabel}>{Copy.chat.reportCategoryLabel}</Text>
        <View style={styles.categoryRow}>
          {REPORT_CATEGORIES.map((cat) => {
            const active = category === cat;
            return (
              <PressableScale
                key={cat}
                accessibilityRole="button"
                accessibilityState={{ selected: active }}
                accessibilityLabel={CATEGORY_LABELS[cat]}
                onPress={() => setCategory(cat)}
                haptic="light"
                style={[styles.categoryPill, active ? styles.categoryPillActive : null]}
              >
                <Text
                  style={[styles.categoryPillText, active ? styles.categoryPillTextActive : null]}
                >
                  {CATEGORY_LABELS[cat]}
                </Text>
              </PressableScale>
            );
          })}
        </View>

        <Text style={styles.sectionLabel}>{Copy.chat.reportNoteLabel}</Text>
        <TextInput
          value={note}
          onChangeText={(t) => setNote(t.slice(0, REPORT_NOTE_MAX_LEN))}
          placeholder={Copy.chat.reportNotePlaceholder}
          placeholderTextColor={C.muted}
          multiline
          accessibilityLabel={A11Y.labels.reportNote}
          accessibilityHint={A11Y.hints.reportNote}
          style={styles.noteInput}
        />
        <Text style={styles.noteCounter}>
          {note.length}/{REPORT_NOTE_MAX_LEN}
        </Text>

        <Text style={styles.sectionLabel}>{Copy.chat.reportPreviewTitle}</Text>
        <Text style={styles.previewHint}>{Copy.chat.reportPreviewHint}</Text>

        {hasMessages ? (
          <View style={styles.previewList}>
            {props.messages.map((m, idx) => (
              <View key={`${m.sentAt}-${idx}`} style={styles.previewRow}>
                <Text style={styles.previewMeta}>
                  {m.isOwn ? Copy.chat.senderYou : Copy.chat.senderThem}
                  {"  ·  "}
                  {formatTimestamp(m.sentAt)}
                </Text>
                <Text style={styles.previewText}>{m.plaintext}</Text>
              </View>
            ))}
          </View>
        ) : (
          <Text style={styles.previewEmptyText}>{Copy.chat.reportPreviewEmpty}</Text>
        )}

        <PressableScale
          accessibilityRole="button"
          accessibilityLabel={A11Y.labels.reportSubmit}
          accessibilityHint={A11Y.hints.reportSubmit}
          onPress={() =>
            props.onSubmit({
              category,
              note: note.trim().length > 0 ? note.trim() : undefined,
            })
          }
          disabled={!canSubmit}
          haptic="medium"
          style={[styles.submitBtn, !canSubmit ? styles.submitBtnDisabled : null]}
        >
          {props.submitting ? (
            <ActivityIndicator color={C.text1} />
          ) : (
            <Text style={styles.submitBtnText}>{Copy.chat.reportSubmit}</Text>
          )}
        </PressableScale>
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
    sectionLabel: {
      ...T.labelCaps(C),
      color: C.muted,
      marginBottom: SR.S2,
      marginTop: SR.S3,
    },
    categoryRow: {
      flexDirection: "row",
      flexWrap: "wrap",
      gap: rs(8),
    },
    categoryPill: {
      paddingHorizontal: rs(14),
      paddingVertical: rs(8),
      borderRadius: R.pill,
      borderWidth: 1,
      borderColor: C.border1,
      backgroundColor: C.surface1,
    },
    categoryPillActive: {
      borderColor: C.ember,
      backgroundColor: C.surface2,
    },
    categoryPillText: {
      ...T.labelCaps(C),
      color: C.muted,
    },
    categoryPillTextActive: {
      color: C.ember,
    },
    noteInput: {
      minHeight: rs(72),
      borderWidth: 1,
      borderColor: C.border1,
      borderRadius: R.md,
      backgroundColor: C.surface1,
      color: C.text1,
      padding: SR.S3,
      textAlignVertical: "top",
      fontFamily: fonts.regular,
      fontSize: rf(14),
    },
    noteCounter: {
      ...T.meta(C),
      color: C.muted,
      textAlign: "right",
      marginTop: rs(4),
    },
    previewHint: {
      ...T.meta(C),
      color: C.text2,
      marginBottom: SR.S2,
    },
    previewList: {
      gap: rs(10),
    },
    previewRow: {
      backgroundColor: C.surface1,
      borderWidth: 1,
      borderColor: C.border0,
      borderRadius: R.md,
      padding: SR.S3,
    },
    previewMeta: {
      ...T.meta(C),
      color: C.muted,
      marginBottom: rs(4),
    },
    previewText: {
      ...T.body(C),
      color: C.text1,
    },
    previewEmptyText: {
      ...T.body(C),
      color: C.muted,
      fontStyle: "italic",
      paddingVertical: SR.S3,
      textAlign: "center",
    },
    submitBtn: {
      minHeight: rs(52),
      marginTop: SR.S5,
      borderRadius: R.md,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: C.ember,
    },
    submitBtnDisabled: {
      opacity: 0.45,
    },
    submitBtnText: {
      ...T.button(C),
      color: C.bg,
    },
  });
}
