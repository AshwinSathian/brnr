import { rs } from "./scale";
import { S } from "./spacing";

export const IconSizes = {
  sm: rs(18),
  md: rs(22),
  lg: rs(26),
} as const;

export const ICON_TOUCH_TARGET = Math.max(44, rs(44));

export const IconHitSlop = {
  compact: S.S2,
  comfortable: S.S3,
} as const;
