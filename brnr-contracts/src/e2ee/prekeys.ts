/**
 * The signed prekey for BRNR clients, shared by web and mobile. Identity is per chat (D3), so
 * each chat identity has one SPK for its whole life: no rotation and no one-time prekeys, so
 * every handshake is 3-DH. Each platform supplies a PrekeyStore.
 */
import type { DeviceIdentityKeyPair, E2ee, KeyStore, SignedPrekeyPair } from "brnr-e2ee";

/** The one SPK's id: identity is per chat, so ids never need to differ. */
export const SPK_ID = 1;

export interface PrekeyStore extends Pick<KeyStore, "getSpk"> {
  putSpk(spk: SignedPrekeyPair): Promise<void>;
}

/** The SPK to publish: generated and stored on first use, the same one after that. */
export async function currentSpk(
  e2ee: E2ee,
  device: DeviceIdentityKeyPair,
  store: PrekeyStore,
): Promise<SignedPrekeyPair> {
  const stored = await store.getSpk(SPK_ID);
  if (stored !== undefined) return stored;
  const spk = e2ee.generateSignedPrekey(device, SPK_ID);
  await store.putSpk(spk);
  return spk;
}
