import { IsBase64, IsInt, IsString, IsUUID, Max, Min, MinLength } from "class-validator";

export const BRNR_MEDIA_ROUTES = {
  root: "media",
  blobPattern: ":mediaId",
} as const;

/** Max encrypted blob size: 4 MiB base64-encoded (~3 MiB raw). */
export const MEDIA_MAX_BLOB_BYTES = 4_194_304 as const;

/** Mime types the server will accept. */
export const MEDIA_ALLOWED_MIMES = ["image/jpeg", "image/png", "audio/aac", "audio/mp4"] as const;
export type MediaMimeType = (typeof MEDIA_ALLOWED_MIMES)[number];

export class BrnrMediaUploadDto {
  /** Base64-encoded nacl.secretbox ciphertext (nonce-prefixed). */
  @IsBase64()
  blob!: string;

  /** TTL in seconds — must not exceed MESSAGE_TTL_SEC. */
  @IsInt()
  @Min(60)
  @Max(86400)
  ttlSec!: number;
}

export class BrnrMediaUploadResponseDto {
  @IsUUID()
  mediaId!: string;

  @IsString()
  @MinLength(1)
  expiresAt!: string;
}

/**
 * Structured payload embedded in the E2EE message body for media messages.
 * The client JSON-stringifies this and uses it as the plaintext body before encryption.
 */
export type BrnrMediaBodyPayload = Readonly<{
  /** Sentinel used to detect media messages client-side. */
  _brnrMedia: Readonly<{
    id: string;
    /** base64 nacl.secretbox key (32 bytes). */
    keyB64: string;
    /** base64 nacl.secretbox nonce (24 bytes). */
    nonceB64: string;
    mime: MediaMimeType;
  }>;
}>;

export const BRNR_MEDIA_SENTINEL = "_brnrMedia" as const;

export function parseBrnrMediaBody(plaintext: string): BrnrMediaBodyPayload | null {
  if (!plaintext.startsWith('{"_brnrMedia":')) return null;
  try {
    const parsed = JSON.parse(plaintext) as unknown;
    if (
      parsed !== null &&
      typeof parsed === "object" &&
      BRNR_MEDIA_SENTINEL in parsed
    ) {
      return parsed as BrnrMediaBodyPayload;
    }
  } catch {
    // not a media body
  }
  return null;
}
