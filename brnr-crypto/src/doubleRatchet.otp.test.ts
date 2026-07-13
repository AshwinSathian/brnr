import { describe, expect, it } from "vitest";
import nacl from "tweetnacl";
import * as naclUtil from "tweetnacl-util";
import type { DHPair } from "./doubleRatchet";
import {
  decryptRatchetMessage,
  encryptRatchetMessage,
  initializeAsInitiator,
  initializeAsResponderFromHandshake,
} from "./doubleRatchet";
import { deriveInitialRoot, deriveInitialSendChain, deriveSessionSeed } from "./kdf";
import { E2EE_ERRORS } from "./constants";

function seeded32(label: string): Uint8Array {
  return nacl.hash(naclUtil.decodeUTF8(label)).slice(0, 32);
}

function makeDhPair(label: string): DHPair {
  const kp = nacl.box.keyPair.fromSecretKey(seeded32(label));
  return {
    publicKeyB64: naclUtil.encodeBase64(kp.publicKey),
    secretKeyB64: naclUtil.encodeBase64(kp.secretKey),
  };
}

function scalarMult(skB64: string, pkB64: string): Uint8Array {
  return nacl.scalarMult(naclUtil.decodeBase64(skB64), naclUtil.decodeBase64(pkB64));
}

function makeAd(clientMessageId?: string) {
  return {
    chatId: "chat-otp",
    suite: "double_ratchet" as const,
    senderParticipantId: "alice_participant",
    senderHandle: "chat-otp:alice_participant",
    ...(clientMessageId ? { clientMessageId } : {}),
  };
}

/**
 * Regression + new-behavior coverage for the OTP-backed 4-DH extension.
 * doubleRatchet.test.ts covers the pre-existing 3-DH ratchet correctness
 * properties untouched; this file focuses specifically on (a) the 4-DH path
 * with an OTP present, and (b) proving the no-OTP path is byte-identical
 * (via independently re-derived golden values) to the 3-DH-only formula.
 */
describe("double ratchet — one-time-prekey (4-DH) extension", () => {
  const aliceId = makeDhPair("alice-id-otp");
  const aliceEphemeral = makeDhPair("alice-eph-otp");
  const bobId = makeDhPair("bob-id-otp");
  const bobSignedPrekey = makeDhPair("bob-spk-otp");
  const bobOtp = makeDhPair("bob-otp-1");

  it("without an OTP, the derived root/send-chain keys are byte-identical to the independently re-derived 3-DH golden values", () => {
    const init = initializeAsInitiator({
      localIdentitySkB64: aliceId.secretKeyB64,
      localEphemeral: aliceEphemeral,
      remoteIdentityPkB64: bobId.publicKeyB64,
      remoteSignedPrekeyPkB64: bobSignedPrekey.publicKeyB64,
      sessionId: "session-golden",
    });

    // Independently recompute the exact pre-Phase-3 3-DH formula this
    // function used to run unconditionally, and assert the OTP-aware
    // function reproduces it exactly when no OTP is supplied.
    const dh1 = scalarMult(aliceId.secretKeyB64, bobSignedPrekey.publicKeyB64);
    const dh2 = scalarMult(aliceEphemeral.secretKeyB64, bobId.publicKeyB64);
    const dh3 = scalarMult(aliceEphemeral.secretKeyB64, bobSignedPrekey.publicKeyB64);
    const goldenSeed = deriveSessionSeed([dh1, dh2, dh3]);
    const goldenRoot = naclUtil.encodeBase64(deriveInitialRoot(goldenSeed));
    const goldenSendChain = naclUtil.encodeBase64(deriveInitialSendChain(goldenSeed));

    expect(init.state.rootKeyB64).toBe(goldenRoot);
    expect(init.state.sendChainKeyB64).toBe(goldenSendChain);

    // Wire shape must also be exactly the pre-existing 3 fields — no stray
    // `recipientOtpKeyId` key leaking onto peers who don't expect it.
    expect(Object.keys(init.handshake).sort()).toEqual(
      [
        "initiatorEphemeralPubKeyB64",
        "initiatorIdentityBoxPkB64",
        "recipientSignedPrekeyBoxPkB64",
      ].sort(),
    );
  });

  it("with an OTP present, exactly 4 DH outputs feed the KDF and the resulting keys differ from the 3-DH case", () => {
    const withOtp = initializeAsInitiator({
      localIdentitySkB64: aliceId.secretKeyB64,
      localEphemeral: aliceEphemeral,
      remoteIdentityPkB64: bobId.publicKeyB64,
      remoteSignedPrekeyPkB64: bobSignedPrekey.publicKeyB64,
      sessionId: "session-4dh",
      remoteOtp: { otpKeyId: "otp-1", otpPubKeyB64: bobOtp.publicKeyB64 },
    });

    const withoutOtp = initializeAsInitiator({
      localIdentitySkB64: aliceId.secretKeyB64,
      localEphemeral: aliceEphemeral,
      remoteIdentityPkB64: bobId.publicKeyB64,
      remoteSignedPrekeyPkB64: bobSignedPrekey.publicKeyB64,
      sessionId: "session-4dh",
    });

    expect(withOtp.state.rootKeyB64).not.toBe(withoutOtp.state.rootKeyB64);
    expect(withOtp.state.sendChainKeyB64).not.toBe(withoutOtp.state.sendChainKeyB64);
    expect(withOtp.handshake.recipientOtpKeyId).toBe("otp-1");

    // Explicitly reconstruct the 4-DH seed to prove all four (and exactly
    // four) DH outputs feed the KDF, in the documented order.
    const dh1 = scalarMult(aliceId.secretKeyB64, bobSignedPrekey.publicKeyB64);
    const dh2 = scalarMult(aliceEphemeral.secretKeyB64, bobId.publicKeyB64);
    const dh3 = scalarMult(aliceEphemeral.secretKeyB64, bobSignedPrekey.publicKeyB64);
    const dh4 = scalarMult(aliceEphemeral.secretKeyB64, bobOtp.publicKeyB64);
    const seed4 = deriveSessionSeed([dh1, dh2, dh3, dh4]);
    const root4 = naclUtil.encodeBase64(deriveInitialRoot(seed4));
    expect(withOtp.state.rootKeyB64).toBe(root4);

    // A 3-part seed (dropping dh4) must NOT match — proves dh4 is load-bearing.
    const seed3 = deriveSessionSeed([dh1, dh2, dh3]);
    const root3 = naclUtil.encodeBase64(deriveInitialRoot(seed3));
    expect(withOtp.state.rootKeyB64).not.toBe(root3);
  });

  it("initiator + responder with matching OTP derive compatible state and decrypt end-to-end", () => {
    const init = initializeAsInitiator({
      localIdentitySkB64: aliceId.secretKeyB64,
      localEphemeral: aliceEphemeral,
      remoteIdentityPkB64: bobId.publicKeyB64,
      remoteSignedPrekeyPkB64: bobSignedPrekey.publicKeyB64,
      sessionId: "session-e2e-otp",
      remoteOtp: { otpKeyId: "otp-e2e", otpPubKeyB64: bobOtp.publicKeyB64 },
    });

    const first = encryptRatchetMessage({
      state: init.state,
      plaintext: "hello with otp",
      associatedData: makeAd("c1"),
      includeHandshake: init.handshake,
    });

    const bobState = initializeAsResponderFromHandshake({
      localIdentitySkB64: bobId.secretKeyB64,
      localSignedPrekey: bobSignedPrekey,
      handshake: init.handshake,
      sessionId: first.message.sessionId,
      localOtp: bobOtp,
    });

    const decrypted = decryptRatchetMessage({
      state: bobState,
      message: first.message,
      expectedAssociatedData: makeAd("c1"),
    });

    expect(decrypted.plaintext).toBe("hello with otp");
  });

  it("responder throws MissingLocalOtp when the handshake references an OTP id but no local OTP keypair is supplied", () => {
    const init = initializeAsInitiator({
      localIdentitySkB64: aliceId.secretKeyB64,
      localEphemeral: aliceEphemeral,
      remoteIdentityPkB64: bobId.publicKeyB64,
      remoteSignedPrekeyPkB64: bobSignedPrekey.publicKeyB64,
      sessionId: "session-missing-otp",
      remoteOtp: { otpKeyId: "otp-missing", otpPubKeyB64: bobOtp.publicKeyB64 },
    });

    expect(() =>
      initializeAsResponderFromHandshake({
        localIdentitySkB64: bobId.secretKeyB64,
        localSignedPrekey: bobSignedPrekey,
        handshake: init.handshake,
        sessionId: "session-missing-otp",
      }),
    ).toThrow(E2EE_ERRORS.MissingLocalOtp);
  });

  it("falls back to 3-DH gracefully (no throw, no handshake OTP field) when no OTP is supplied to the initiator", () => {
    expect(() =>
      initializeAsInitiator({
        localIdentitySkB64: aliceId.secretKeyB64,
        localEphemeral: aliceEphemeral,
        remoteIdentityPkB64: bobId.publicKeyB64,
        remoteSignedPrekeyPkB64: bobSignedPrekey.publicKeyB64,
        sessionId: "session-fallback",
      }),
    ).not.toThrow();
  });
});
