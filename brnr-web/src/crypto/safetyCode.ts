/**
 * Web wrapper around @brnr/crypto's shared, cross-platform safety-number
 * derivation. The 12 five-digit groups are the value that must be compared
 * across devices — an emoji mnemonic is derived FROM those same digits
 * purely for a friendlier at-a-glance display; it carries no independent
 * entropy and is never the compared value.
 */
import { computeSafetyNumber, formatSafetyNumber, type SafetyNumberGroups } from "@brnr/crypto";

export const SAFETY_EMOJI_SET = [
  '🔥','❄️','🌊','⚡','🌙','⭐','🔮','🎯',
  '🛡️','🗝️','🔐','💎','🏔️','🌿','🦋','🐉',
  '🎭','🎪','🎨','🎵','🌺','🍄','🦊','🐺',
  '🌌','🚀','⚓','🎲','🔔','💡','🌍','🏴‍☠️',
];

const EMOJI_MNEMONIC_GROUP_COUNT = 6;

export type SafetyCode = Readonly<{
  /** The canonical, cross-platform-identical compared value. */
  digitGroups: SafetyNumberGroups;
  /** Decoration only, derived from digitGroups — never the compared value. */
  emojis: ReadonlyArray<string>;
}>;

export function deriveSafetyCode(
  myIdentitySignPkB64: string,
  peerIdentitySignPkB64: string,
): SafetyCode {
  const digitGroups = computeSafetyNumber(myIdentitySignPkB64, peerIdentitySignPkB64);
  const emojis = digitGroups
    .slice(0, EMOJI_MNEMONIC_GROUP_COUNT)
    .map((group) => SAFETY_EMOJI_SET[Number(group) % SAFETY_EMOJI_SET.length]);
  return { digitGroups, emojis };
}

export function formatSafetyCode(code: SafetyCode): string {
  return formatSafetyNumber(code.digitGroups);
}

export function formatSafetyEmojis(emojis: ReadonlyArray<string>): string {
  return emojis.join(' ');
}
