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
      shadowOpacity: 0.15,
      shadowRadius: 10,
      shadowOffset: { width: 0, height: 3 },
      elevation: 3,
    },
    secureNoticeText: {
      ...T.metaStrong(C),
      color: C.fg,
      letterSpacing: 0.4,
      fontSize: rf(12),
    },
    shimmer: {
      ...StyleSheet.absoluteFillObject,
      width: rs(60),
      backgroundColor: "rgba(255,255,255,0.15)",
      transform: [{ skewX: "-18deg" }],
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
      color: C.textPrimary,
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
    typingIndicator: {
      paddingHorizontal: SR.S4,
      paddingBottom: SR.S1,
    },
    composer: {
      borderTopWidth: 1,
      borderTopColor: tokens.dividerSubtle,
      paddingTop: SR.S2,
      paddingHorizontal: SR.S3,
      backgroundColor: tokens.glassHeader,
    },
    composerRow: {
      flexDirection: "row",
      alignItems: "flex-end",
      gap: SR.S2,
    },
    inputShell: {
      flex: 1,
      borderWidth: 1,
      borderColor: tokens.dividerSubtle,
      borderRadius: R.xl,
      backgroundColor: tokens.surfaceRaised,
      // Do NOT use overflow: 'hidden' — clips natural height growth on Android.
      ...tokens.shadowSoft,
    },
    inputShellFocused: {
      borderColor: C.ember,
      ...tokens.shadowAccent,
    },
    input: {
      paddingHorizontal: INPUT_PADDING_H,
      paddingTop: rs(10),
      paddingBottom: rs(10),
      ...T.bodyLg(C),
      fontSize: rf(16),
      lineHeight: INPUT_LINE_HEIGHT,
      color: C.textPrimary,
      fontFamily: fonts.regular,
    },
    // Fades in when approaching the character limit; absolute so it never
    // affects the layout height of the shell.
    composerCounter: {
      position: "absolute",
      right: INPUT_PADDING_H,
      bottom: rs(8),
      ...T.meta(C),
      color: C.muted,
    },
    burnBtn: {
      width: ICON_TOUCH_TARGET,
      height: ICON_TOUCH_TARGET,
      borderRadius: R.pill,
      borderWidth: 1,
      borderColor: tokens.dividerSubtle,
      alignItems: "center",
      justifyContent: "center",
    },
    burnBtnActive: {
      borderColor: C.ember,
      backgroundColor: tokens.warningSubtle,
    },
    sendBtn: {
      width: ICON_TOUCH_TARGET,
      height: ICON_TOUCH_TARGET,
      borderRadius: R.pill,
      borderWidth: 1,
      alignItems: "center",
      justifyContent: "center",
      overflow: "hidden",
    },
    sendBtnActive: {
      borderColor: C.ember,
      ...tokens.shadowAccent,
    },
    sendBtnIdle: {
      backgroundColor: tokens.surface2,
      borderColor: tokens.dividerSubtle,
      opacity: 0.5,
    },
    sendBtnGradient: {
      ...StyleSheet.absoluteFillObject,
      alignItems: "center",
      justifyContent: "center",
    },
  });
}
