export const SAFETY_EMOJI_SET = [
  '🔥','❄️','🌊','⚡','🌙','⭐','🔮','🎯',
  '🛡️','🗝️','🔐','💎','🏔️','🌿','🦋','🐉',
  '🎭','🎪','🎨','🎵','🌺','🍄','🦊','🐺',
  '🌌','🚀','⚓','🎲','🔔','💡','🌍','🏴‍☠️',
];

export async function deriveSafetyCode(
  myIdentitySignPkB64: string,
  peerIdentitySignPkB64: string,
): Promise<string[]> {
  const sorted = [myIdentitySignPkB64, peerIdentitySignPkB64].sort();
  const combined = sorted[0] + ':' + sorted[1];
  const bytes = new TextEncoder().encode(combined);
  const hashBuffer = await crypto.subtle.digest('SHA-256', bytes);
  const hashBytes = new Uint8Array(hashBuffer);
  return Array.from(hashBytes.slice(0, 6)).map(
    (byte) => SAFETY_EMOJI_SET[byte % SAFETY_EMOJI_SET.length],
  );
}

export function formatSafetyCode(emojis: string[]): string {
  return emojis.join(' ');
}
