import type { MessageEnvelope } from "@brnr/contracts";
import { DeleteCapabilityErrorCode } from "@brnr/contracts";
import { LayoutAnimation, Platform, UIManager } from "react-native";
import { rlh, rs } from "../../styles/scale";
import { SR } from "../../styles/spacing";

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null;
}

export function isDeleteCapabilityMissingError(v: unknown): boolean {
  if (!isRecord(v)) return false;
  return v.code === DeleteCapabilityErrorCode.Missing;
}

export function getClientMessageId(env: MessageEnvelope): string | null {
  const maybe = env as unknown;
  if (!isRecord(maybe)) return null;
  const v = maybe["clientMessageId"];
  return typeof v === "string" && v.length > 0 ? v : null;
}

export const COMPOSER_MIN_H = Math.max(44, rs(44));
export const COMPOSER_MAX_H = rs(140);
export const LIST_BOTTOM_GAP = SR.S3;
export const COMPOSER_KEYBOARD_GAP = SR.S2;

export const INPUT_LINE_HEIGHT = rlh(16, 20);
export const INPUT_PADDING_H = SR.S3;
export const COUNTER_WARNING_REMAINING = 20;
export const WIPE_ANIMATION_MS = 330;
export const SECURE_NOTICE_MS = 1200;
export const GOODBYE_FADE_MS = 120;

export function clamp(n: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, n));
}

export function enableLayoutAnimationsIfNeeded(): void {
  if (Platform.OS !== "android") return;
  const runtime = globalThis as { nativeFabricUIManager?: unknown };
  if (runtime.nativeFabricUIManager) return;
  if (UIManager.setLayoutAnimationEnabledExperimental) {
    UIManager.setLayoutAnimationEnabledExperimental(true);
  }
}

export function animateMessageLayout(reduceMotion: boolean): void {
  if (reduceMotion) return;
  // No `create` property: AnimatedMessageRow owns entrance animations via the
  // Animated API (native driver). Adding LayoutAnimation's opacity create here
  // would conflict at the native layer — both systems fight over the same
  // opacity property and the message can end up stuck invisible.
  LayoutAnimation.configureNext({
    duration: 170,
    update: {
      type: LayoutAnimation.Types.easeInEaseOut,
    },
    delete: {
      type: LayoutAnimation.Types.easeInEaseOut,
      property: LayoutAnimation.Properties.opacity,
    },
  });
}
