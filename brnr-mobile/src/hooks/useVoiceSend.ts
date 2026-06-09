import type { BrnrMediaBodyPayload } from "@brnr/contracts";
import { Audio } from "expo-av";
import nacl from "tweetnacl";
import * as naclUtil from "tweetnacl-util";
import { uploadMedia } from "../api/media";

const MEDIA_TTL_SEC = 86400;
// Max voice clip: 2 minutes to keep blob sizes manageable.
const MAX_DURATION_MS = 120_000;

export type VoiceRecordingState =
  | { phase: "idle" }
  | { phase: "recording"; startedAt: number }
  | { phase: "uploading" }
  | { phase: "error"; reason: string };

export type VoiceSendResult =
  | { ok: true; bodyPayload: BrnrMediaBodyPayload; durationMs: number }
  | { ok: false; reason: "cancelled" | "permission_denied" | "upload_failed" | "too_short" };

const MIN_DURATION_MS = 500;

let activeRecording: Audio.Recording | null = null;

export async function startVoiceRecording(): Promise<"ok" | "permission_denied" | "error"> {
  try {
    const perm = await Audio.requestPermissionsAsync();
    if (!perm.granted) return "permission_denied";

    await Audio.setAudioModeAsync({
      allowsRecordingIOS: true,
      playsInSilentModeIOS: true,
    });

    const { recording } = await Audio.Recording.createAsync(
      Audio.RecordingOptionsPresets.HIGH_QUALITY,
      undefined,
      MAX_DURATION_MS,
    );

    activeRecording = recording;
    return "ok";
  } catch {
    return "error";
  }
}

export async function stopAndSendVoice(): Promise<VoiceSendResult> {
  const recording = activeRecording;
  activeRecording = null;

  if (!recording) return { ok: false, reason: "cancelled" };

  try {
    await recording.stopAndUnloadAsync();
    await Audio.setAudioModeAsync({ allowsRecordingIOS: false });

    const status = await recording.getStatusAsync();
    const durationMs = status.durationMillis ?? 0;

    if (durationMs < MIN_DURATION_MS) {
      return { ok: false, reason: "too_short" };
    }

    const uri = recording.getURI();
    if (!uri) return { ok: false, reason: "upload_failed" };

    // Read the recorded file and convert to bytes.
    const response = await fetch(uri);
    const arrayBuffer = await response.arrayBuffer();
    const audioBytes = new Uint8Array(arrayBuffer);

    const key = nacl.randomBytes(nacl.secretbox.keyLength);
    const nonce = nacl.randomBytes(nacl.secretbox.nonceLength);
    const ciphertext = nacl.secretbox(audioBytes, nonce, key);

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
        mime: "audio/aac",
      },
    };

    return { ok: true, bodyPayload, durationMs };
  } catch {
    activeRecording = null;
    return { ok: false, reason: "upload_failed" };
  }
}

export async function cancelVoiceRecording(): Promise<void> {
  const recording = activeRecording;
  activeRecording = null;

  if (!recording) return;
  try {
    await recording.stopAndUnloadAsync();
    await Audio.setAudioModeAsync({ allowsRecordingIOS: false });
  } catch {
    // best-effort cleanup
  }
}
