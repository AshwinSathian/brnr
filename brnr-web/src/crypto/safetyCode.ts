/**
 * Display helpers for the safety number. The 12 five-digit groups come from @brnr/e2ee
 * (SPEC §12) and are the value compared across devices. The emoji mnemonic is derived from
 * those digits for an at-a-glance display only; it carries no independent entropy and is
 * never the compared value.
 */
export const SAFETY_EMOJI_SET = [
  '🔥','❄️','🌊','⚡','🌙','⭐','🔮','🎯',
  '🛡️','🗝️','🔐','💎','🏔️','🌿','🦋','🐉',
  '🎭','🎪','🎨','🎵','🌺','🍄','🦊','🐺',
  '🌌','🚀','⚓','🎲','🔔','💡','🌍','🏴‍☠️',
];

const EMOJI_MNEMONIC_GROUP_COUNT = 6;

export type SafetyCode = Readonly<{
  /** The canonical, cross-platform-identical compared value. */
  digitGroups: ReadonlyArray<string>;
  /** Decoration only, derived from digitGroups — never the compared value. */
  emojis: ReadonlyArray<string>;
}>;

export function safetyCodeFromGroups(digitGroups: ReadonlyArray<string>): SafetyCode {
  const emojis = digitGroups
    .slice(0, EMOJI_MNEMONIC_GROUP_COUNT)
    .map((group) => SAFETY_EMOJI_SET[Number(group) % SAFETY_EMOJI_SET.length]);
  return { digitGroups, emojis };
}

/** 3 rows of 4 groups. */
export function formatSafetyCode(code: SafetyCode): string {
  const rows: string[] = [];
  for (let i = 0; i < code.digitGroups.length; i += 4) rows.push(code.digitGroups.slice(i, i + 4).join(" "));
  return rows.join("\n");
}

export function formatSafetyEmojis(emojis: ReadonlyArray<string>): string {
  return emojis.join(' ');
}
