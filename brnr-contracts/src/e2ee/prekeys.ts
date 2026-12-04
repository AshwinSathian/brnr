/**
 * The creator's prekey, bundle and invite for one chat (brnr-e2ee SPEC §5), shared by web and
 * mobile. Identity is per chat (D3), so each chat has one prekey for its whole life: it is never
 * rotated, and its id never needs to differ.
 */
import type { Bundle, DeviceIdentity, E2ee, Invite, Prekey } from "brnr-e2ee";

/** The one prekey's id: identity is per chat, so ids never need to differ (SPEC §16 item 4). */
export const PREKEY_ID = 1;

/** A new prekey for `conversationId`, the bundle the server publishes and the invite for the link. */
export function openConversation(
  e2ee: E2ee,
  self: DeviceIdentity,
  conversationId: string,
): { prekey: Prekey; bundle: Bundle; invite: Invite } {
  const prekey = e2ee.generatePrekey({ conversationId, prekeyId: PREKEY_ID });
  const bundle = e2ee.buildBundle({ device: self, prekey });
  return { prekey, bundle, invite: e2ee.createInvite({ conversationId, bundle, prekey }) };
}
