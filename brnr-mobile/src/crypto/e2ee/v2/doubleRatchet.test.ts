import type { DHPair } from "./doubleRatchet";
import {
  buildAssociatedData,
  decryptRatchetMessage,
  deserializeState,
  encryptRatchetMessage,
  initializeAsInitiator,
  initializeAsResponderFromHandshake,
  serializeState,
} from "./doubleRatchet";
import nacl from "tweetnacl";
import * as naclUtil from "tweetnacl-util";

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

describe("double ratchet v2", () => {
  const aliceId = makeDhPair("alice-id");
  const aliceEphemeral = makeDhPair("alice-eph");
  const bobId = makeDhPair("bob-id");
  const bobSignedPrekey = makeDhPair("bob-spk");

  function makeAliceAd(clientMessageId?: string) {
    return buildAssociatedData({
      chatId: "chat-v2",
      senderParticipantId: "alice_participant",
      senderHandle: "chat-v2:alice_participant",
      clientMessageId,
    });
  }

  function makeBobAd(clientMessageId?: string) {
    return buildAssociatedData({
      chatId: "chat-v2",
      senderParticipantId: "bob_participant",
      senderHandle: "chat-v2:bob_participant",
      clientMessageId,
    });
  }

  it("initiator/responder derive compatible state and decrypt", () => {
    const init = initializeAsInitiator({
      localIdentitySkB64: aliceId.secretKeyB64,
      localEphemeral: aliceEphemeral,
      remoteIdentityPkB64: bobId.publicKeyB64,
      remoteSignedPrekeyPkB64: bobSignedPrekey.publicKeyB64,
      sessionId: "session-a-b",
    });

    const first = encryptRatchetMessage({
      state: init.state,
      plaintext: "hello bob",
      associatedData: makeAliceAd("c1"),
      includeHandshake: init.handshake,
    });

    const bobState = initializeAsResponderFromHandshake({
      localIdentitySkB64: bobId.secretKeyB64,
      localSignedPrekey: bobSignedPrekey,
      handshake: init.handshake,
      sessionId: first.message.sessionId,
    });

    const decrypted = decryptRatchetMessage({
      state: bobState,
      message: first.message,
      expectedAssociatedData: makeAliceAd("c1"),
    });

    expect(decrypted.plaintext).toBe("hello bob");
  });

  it("ratchet step invalidates stale chain state", () => {
    const init = initializeAsInitiator({
      localIdentitySkB64: aliceId.secretKeyB64,
      localEphemeral: aliceEphemeral,
      remoteIdentityPkB64: bobId.publicKeyB64,
      remoteSignedPrekeyPkB64: bobSignedPrekey.publicKeyB64,
      sessionId: "session-ratchet",
    });

    const first = encryptRatchetMessage({
      state: init.state,
      plaintext: "a0",
      associatedData: makeAliceAd("a0"),
      includeHandshake: init.handshake,
    });

    const bobInit = initializeAsResponderFromHandshake({
      localIdentitySkB64: bobId.secretKeyB64,
      localSignedPrekey: bobSignedPrekey,
      handshake: init.handshake,
      sessionId: first.message.sessionId,
    });

    const bobAfterA0 = decryptRatchetMessage({
      state: bobInit,
      message: first.message,
      expectedAssociatedData: makeAliceAd("a0"),
    }).state;

    const bobR1 = encryptRatchetMessage({
      state: bobAfterA0,
      plaintext: "b1",
      associatedData: makeBobAd("b1"),
    });

    const aliceAfterB1 = decryptRatchetMessage({
      state: first.state,
      message: bobR1.message,
      expectedAssociatedData: makeBobAd("b1"),
    }).state;

    const a1 = encryptRatchetMessage({
      state: aliceAfterB1,
      plaintext: "a1-after-ratchet",
      associatedData: makeAliceAd("a1-after-ratchet"),
    });

    expect(() =>
      decryptRatchetMessage({
        state: bobAfterA0,
        message: a1.message,
        expectedAssociatedData: makeAliceAd("a1-after-ratchet"),
      }),
    ).toThrow();

    const ok = decryptRatchetMessage({
      state: bobR1.state,
      message: a1.message,
      expectedAssociatedData: makeAliceAd("a1-after-ratchet"),
    });
    expect(ok.plaintext).toBe("a1-after-ratchet");
  });

  it("supports skipped keys window and rejects replay", () => {
    const init = initializeAsInitiator({
      localIdentitySkB64: aliceId.secretKeyB64,
      localEphemeral: aliceEphemeral,
      remoteIdentityPkB64: bobId.publicKeyB64,
      remoteSignedPrekeyPkB64: bobSignedPrekey.publicKeyB64,
      sessionId: "session-skip",
    });

    const first = encryptRatchetMessage({
      state: init.state,
      plaintext: "a0",
      associatedData: makeAliceAd("a0"),
      includeHandshake: init.handshake,
    });

    const bobInit = initializeAsResponderFromHandshake({
      localIdentitySkB64: bobId.secretKeyB64,
      localSignedPrekey: bobSignedPrekey,
      handshake: init.handshake,
      sessionId: first.message.sessionId,
    });

    let bobState = decryptRatchetMessage({
      state: bobInit,
      message: first.message,
      expectedAssociatedData: makeAliceAd("a0"),
    }).state;

    const a1 = encryptRatchetMessage({
      state: first.state,
      plaintext: "a1",
      associatedData: makeAliceAd("a1"),
    });
    const a2 = encryptRatchetMessage({
      state: a1.state,
      plaintext: "a2",
      associatedData: makeAliceAd("a2"),
    });
    const a3 = encryptRatchetMessage({
      state: a2.state,
      plaintext: "a3",
      associatedData: makeAliceAd("a3"),
    });

    const d1 = decryptRatchetMessage({
      state: bobState,
      message: a1.message,
      expectedAssociatedData: makeAliceAd("a1"),
    });
    bobState = d1.state;

    const d3 = decryptRatchetMessage({
      state: bobState,
      message: a3.message,
      expectedAssociatedData: makeAliceAd("a3"),
    });
    bobState = d3.state;

    const d2 = decryptRatchetMessage({
      state: bobState,
      message: a2.message,
      expectedAssociatedData: makeAliceAd("a2"),
    });

    expect(d1.plaintext).toBe("a1");
    expect(d3.plaintext).toBe("a3");
    expect(d2.plaintext).toBe("a2");

    expect(() =>
      decryptRatchetMessage({
        state: d2.state,
        message: a2.message,
        expectedAssociatedData: makeAliceAd("a2"),
      }),
    ).toThrow();
  });

  it("resumes decryption after serialize/deserialize", () => {
    const init = initializeAsInitiator({
      localIdentitySkB64: aliceId.secretKeyB64,
      localEphemeral: aliceEphemeral,
      remoteIdentityPkB64: bobId.publicKeyB64,
      remoteSignedPrekeyPkB64: bobSignedPrekey.publicKeyB64,
      sessionId: "session-persist",
    });

    const first = encryptRatchetMessage({
      state: init.state,
      plaintext: "persist-1",
      associatedData: makeAliceAd("p1"),
      includeHandshake: init.handshake,
    });

    const bobInit = initializeAsResponderFromHandshake({
      localIdentitySkB64: bobId.secretKeyB64,
      localSignedPrekey: bobSignedPrekey,
      handshake: init.handshake,
      sessionId: first.message.sessionId,
    });

    const bobAfterFirst = decryptRatchetMessage({
      state: bobInit,
      message: first.message,
      expectedAssociatedData: makeAliceAd("p1"),
    }).state;

    const raw = serializeState(bobAfterFirst);
    const restored = deserializeState(raw);
    expect(restored).not.toBeNull();

    const second = encryptRatchetMessage({
      state: first.state,
      plaintext: "persist-2",
      associatedData: makeAliceAd("p2"),
    });

    const decrypted = decryptRatchetMessage({
      state: restored!,
      message: second.message,
      expectedAssociatedData: makeAliceAd("p2"),
    });

    expect(decrypted.plaintext).toBe("persist-2");
  });
});
