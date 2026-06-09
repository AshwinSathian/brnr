import type { BrnrMediaBodyPayload } from "@brnr/contracts";
import { useCallback, useRef, useState } from "react";
import nacl from "tweetnacl";
import * as naclUtil from "tweetnacl-util";
import { fetchMediaBlob } from "../api/media";

type MediaFetchState =
  | { status: "idle" }
  | { status: "loading" }
  | { status: "ready"; dataUri: string }
  | { status: "error" };

/**
 * Fetches and decrypts a media blob once. Returns a base64 data-URI
 * suitable for use as an `Image` source or `Audio.Sound` URI.
 */
export function useMediaFetch(payload: BrnrMediaBodyPayload["_brnrMedia"] | null) {
  const [state, setState] = useState<MediaFetchState>({ status: "idle" });
  const fetchedId = useRef<string | null>(null);

  const load = useCallback(async () => {
    if (!payload || fetchedId.current === payload.id) return;
    fetchedId.current = payload.id;
    setState({ status: "loading" });

    try {
      const blobB64 = await fetchMediaBlob(payload.id);
      const blobBytes = naclUtil.decodeBase64(blobB64);

      const nonceLen = nacl.secretbox.nonceLength;
      const nonce = blobBytes.slice(0, nonceLen);
      const ciphertext = blobBytes.slice(nonceLen);

      const key = naclUtil.decodeBase64(payload.keyB64);
      const plainBytes = nacl.secretbox.open(ciphertext, nonce, key);

      if (!plainBytes) {
        setState({ status: "error" });
        return;
      }

      const b64 = naclUtil.encodeBase64(plainBytes);
      const dataUri = `data:${payload.mime};base64,${b64}`;
      setState({ status: "ready", dataUri });
    } catch {
      setState({ status: "error" });
    }
  }, [payload]);

  return { state, load };
}
