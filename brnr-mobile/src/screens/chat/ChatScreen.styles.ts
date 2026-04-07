import { StyleSheet } from "react-native";
import type { MatrixColors } from "../../styles/theme";
import { R, fonts } from "../../styles/theme";
import type { SemanticTokens } from "../../styles/tokens";
import { rf, rs } from "../../styles/scale";
import { SR } from "../../styles/spacing";
import { T } from "../../styles/typography";
import { ICON_TOUCH_TARGET } from "../../styles/icons";
import { INPUT_LINE_HEIGHT, INPUT_PADDING_H } from "./chatScreenHelpers";

export function createChatScreenStyles(
  C: MatrixColors,
  tokens: SemanticTokens,
): ReturnType<typeof StyleSheet.create> {
  return StyleSheet.create({
    safe: { flex: 1, backgroundColor: C.bg },
    root: { flex: 1, backgroundColor: C.bg, fontFamily: fonts.regular },
    messageListWrap: {
      flex: 1,
      position: "relative",
    },
    secureNoticeWrap: {
      alignItems: "center",
      marginTop: SR.S1,
      marginBottom: SR.S1,
      zIndex: 5,
    },
    secureNoticePill: {
      borderRadius: R.pill,
      borderWidth: 1,
      borderColor: tokens.borderAccent,
      backgroundColor: tokens.surfaceAccent,
      paddingHorizontal: SR.S4,
      paddingVertical: rs(7),
      shadowColor: C.fg,
      shadowOpacity: 0.18,
      shadowRadius: 10,
      shadowOffset: { width: 0, height: 3 },
      elevation: 3,
    },
    secureNoticeText: {
      ...T.metaStrong(C),
      color: C.fg,
      textTransform: "uppercase",
      letterSpacing: 0.6,
      fontSize: rf(11),
    },
    connectionBanner: {
      marginHorizontal: SR.S3,
      marginTop: SR.S2,
      marginBottom: SR.S1,
      paddingHorizontal: SR.S3,
      paddingVertical: SR.S2,
      borderWidth: 1,
      borderColor: tokens.dividerSubtle,
      borderRadius: R.md,
      backgroundColor: tokens.surfaceRaised,
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      gap: SR.S2,
    },
    connectionBannerText: {
      ...T.meta(C),
      color: C.fg,
      textTransform: "none",
      flex: 1,
    },
    connectionRetryBtn: {
      minHeight: 44,
      borderRadius: R.pill,
      borderWidth: 1,
      borderColor: tokens.dividerSubtle,
      backgroundColor: tokens.surface2,
      paddingHorizontal: SR.S3,
      alignItems: "center",
      justifyContent: "center",
    },
    connectionRetryBtnDisabled: {
      opacity: 0.7,
    },
    connectionRetryBtnText: {
      ...T.labelCaps(C),
      textAlign: "center",
    },
    composer: {
      borderTopWidth: 1,
      borderTopColor: tokens.dividerSubtle,
      paddingTop: SR.S2,
      paddingHorizontal: SR.S3,
      backgroundColor: tokens.surfaceOverlay,
    },
    inputShell: {
      borderWidth: 1,
      borderColor: tokens.dividerSubtle,
      borderRadius: R.lg,
      backgroundColor: tokens.surfaceRaised,
      // Do NOT use overflow: 'hidden' — it clips the natural height growth on Android.
      ...tokens.shadowSoft,
    },
    inputShellFocused: {
      borderColor: C.fg,
    },
    inputInnerRow: {
      flexDirection: "row",
      alignItems: "flex-end",
    },
    input: {
      flexGrow: 1,
      flexShrink: 1,
      paddingLeft: INPUT_PADDING_H,
      paddingRight: INPUT_PADDING_H,
      paddingTop: rs(10),
      paddingBottom: rs(10),
      ...T.bodyLg(C),
      fontSize: rf(16),
      lineHeight: INPUT_LINE_HEIGHT,
      color: C.fg,
      fontFamily: fonts.regular,
    },
    waRow: {
      flexDirection: "row",
      alignItems: "flex-end",
      gap: SR.S2,
    },
    counterOutside: {
      minWidth: rs(26),
      alignItems: "flex-start",
      justifyContent: "flex-start",
      paddingBottom: SR.S2,
    },
    waCounter: {
      ...T.meta(C),
      color: C.muted,
      textAlign: "left",
    },
    waSendBtn: {
      width: ICON_TOUCH_TARGET,
      height: ICON_TOUCH_TARGET,
      borderRadius: R.pill,
      borderWidth: 1,
      alignItems: "center",
      justifyContent: "center",
    },
    waSendBtnEnabled: {
      backgroundColor: C.fg,
      borderColor: C.fg,
      shadowColor: C.fg,
      shadowOpacity: 0.25,
      shadowRadius: 10,
      shadowOffset: { width: 0, height: 4 },
      elevation: 3,
    },
    waSendBtnDisabled: {
      backgroundColor: tokens.surface2,
      borderColor: tokens.dividerSubtle,
      opacity: 0.5,
    },
  });
}
