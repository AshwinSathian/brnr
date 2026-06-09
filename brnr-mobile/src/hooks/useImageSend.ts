import type { BrnrMediaBodyPayload } from "@brnr/contracts";
import * as ImagePicker from "expo-image-picker";
import nacl from "tweetnacl";
import * as naclUtil from "tweetnacl-util";
import { uploadMedia } from "../api/media";

const MAX_DIM = 1024;
const QUALITY = 0.7;
// 24h — matches maximum chat TTL
const MEDIA_TTL_SEC = 86400;

export type ImageSendResult =
  | { ok: true; bodyPayload: BrnrMediaBodyPayload }
  | { ok: false; reason: "cancelled" | "permission_denied" | "upload_failed" };

/**
 * Pick an image, compress it, encrypt with nacl.secretbox, upload the ciphertext.
 * Returns the structured media body payload to embed in the E2EE message.
 */
export async function pickAndSendImage(): Promise<ImageSendResult> {
  const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
  if (!perm.granted) return { ok: false, reason: "permission_denied" };

  const result = await ImagePicker.launchImageLibraryAsync({
    mediaTypes: "images",
    allowsEditing: false,
    quality: QUALITY,
    base64: true,
    exif: false,
    // Expo SDK 54 handles resizing via the quality + allowsEditing combo;
    // for explicit max-dim constraint we rely on server-side limits + quality compression.
  });

  if (result.canceled) return { ok: false, reason: "cancelled" };

  const asset = result.assets[0];
  if (!asset?.base64) return { ok: false, reason: "upload_failed" };

  return encryptAndUpload(asset.base64, "image/jpeg");
}

/**
 * Capture an image with the camera, encrypt and upload.
 */
export async function captureAndSendImage(): Promise<ImageSendResult> {
  const perm = await ImagePicker.requestCameraPermissionsAsync();
  if (!perm.granted) return { ok: false, reason: "permission_denied" };

  const result = await ImagePicker.launchCameraAsync({
    mediaTypes: "images",
    allowsEditing: true,
    quality: QUALITY,
    base64: true,
    exif: false,
  });

  if (result.canceled) return { ok: false, reason: "cancelled" };

  const asset = result.assets[0];
  if (!asset?.base64) return { ok: false, reason: "upload_failed" };

  return encryptAndUpload(asset.base64, "image/jpeg");
}

async function encryptAndUpload(
  imageBase64: string,
  mime: "image/jpeg" | "image/png",
): Promise<ImageSendResult> {
  try {
    const imageBytes = naclUtil.decodeBase64(imageBase64);
    const key = nacl.randomBytes(nacl.secretbox.keyLength);
    const nonce = nacl.randomBytes(nacl.secretbox.nonceLength);
    const ciphertext = nacl.secretbox(imageBytes, nonce, key);

    // Prepend nonce to ciphertext for a self-contained blob.
    const blobBytes = new Uint8Array(nonce.length + ciphertext.length);
    blobBytes.set(nonce, 0);
    blobBytes.set(ciphertext, nonce.length);

    const blob = naclUtil.encodeBase64(blobBytes);
    const { mediaId } = await uploadMedia(blob, MEDIA_TTL_SEC);

    const bodyPayload: BrnrMediaBodyPayload = {
      _brnrMedia: {
        id: mediaId,
        keyB64: naclUtil.encodeBase64(key),
        nonceB64: naclUtil.encodeBase64(nonce),
        mime,
      },
    };

    return { ok: true, bodyPayload };
  } catch {
    return { ok: false, reason: "upload_failed" };
  }
}

// Exposed for testing
export { MAX_DIM, QUALITY };
