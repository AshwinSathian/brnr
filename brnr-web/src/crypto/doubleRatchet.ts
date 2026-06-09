import type {
  E2eeAssociatedDataV2,
  E2eeDoubleRatchetHeaderV2,
  E2eeDoubleRatchetMessageV2,
  E2eeHandshakeInitV2,
} from "@brnr/contracts";
import { E2eeProtocolVersion, E2eeSuite } from "@brnr/contracts";
import nacl from "tweetnacl";
import { E2EE_V2, E2EE_V2_ERRORS } from "./constants";
import {
  b64ToBytes,
  bindMessageKey,
  bytesToB64,
  bytesToUtf8,
  deriveAdHash,
  deriveInitialRoot,
  deriveInitialSendChain,
  deriveSessionSeed,
  kdfChain,
  kdfRoot,
  utf8ToBytes,
} from "./kdf";

export type DHPair = Readonly<{
  publicKeyB64: string;
  secretKeyB64: string;
}>;

export type SkippedKeyStore = Readonly<Record<string, string>>;

export type DoubleRatchetState = Readonly<{
  sessionId: string;
  rootKeyB64: string;
  dhSelf: DHPair;
  dhRemotePubKeyB64: string | null;
  sendChainKeyB64: string | null;
  recvChainKeyB64: string | null;
  sendMessageNumber: number;
  recvMessageNumber: number;
  previousChainLength: number;
  skipped: SkippedKeyStore;
  skippedOrder: ReadonlyArray<string>;
}>;

function computeSkippedKeyId(dhPubKeyB64: string, messageNumber: number): string {
  return `${dhPubKeyB64}:${messageNumber}`;
}

function randomSessionId(): string {
  return bytesToB64(nacl.randomBytes(16)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function makeDhPair(): DHPair {
  const kp = nacl.box.keyPair();
  return {
    publicKeyB64: bytesToB64(kp.publicKey),
    secretKeyB64: bytesToB64(kp.secretKey),
  };
}

function dh(dhSelfSkB64: string, dhRemotePkB64: string): Uint8Array {
  return nacl.scalarMult(b64ToBytes(dhSelfSkB64), b64ToBytes(dhRemotePkB64));
}

function canonicalizeAssociatedData(ad: E2eeAssociatedDataV2): string {
  return JSON.stringify({
    chatId: ad.chatId,
    protocolVersion: ad.protocolVersion,
    senderParticipantId: ad.senderParticipantId,
    senderHandle: ad.senderHandle,
    clientMessageId: ad.clientMessageId,
    messageId: ad.messageId,
  });
}

function deriveBoundMessageKey(messageKey: Uint8Array, ad: E2eeAssociatedDataV2): Uint8Array {
  return bindMessageKey(messageKey, deriveAdHash(canonicalizeAssociatedData(ad)));
}

function withSkippedInserted(
  skipped: SkippedKeyStore,
  skippedOrder: ReadonlyArray<string>,
  keyId: string,
  msgKeyB64: string,
): Readonly<{ skipped: SkippedKeyStore; skippedOrder: ReadonlyArray<string> }> {
  const nextSkipped = { ...skipped, [keyId]: msgKeyB64 };
  const nextOrder = skippedOrder.filter((k) => k !== keyId).concat(keyId);
  while (nextOrder.length > E2EE_V2.MAX_SKIPPED_KEYS) {
    const oldest = nextOrder.shift();
    if (!oldest) break;
    delete nextSkipped[oldest];
  }
  return {
    skipped: nextSkipped,
    skippedOrder: nextOrder,
  };
}

function validateHeader(header: E2eeDoubleRatchetHeaderV2): void {
  if (!header || typeof header !== "object") {
    throw new Error(E2EE_V2_ERRORS.InvalidHeader);
  }
  if (!Number.isInteger(header.messageNumber) || header.messageNumber < 0) {
    throw new Error(E2EE_V2_ERRORS.InvalidMessageNumber);
  }
  if (!Number.isInteger(header.previousChainLength) || header.previousChainLength < 0) {
    throw new Error(E2EE_V2_ERRORS.InvalidHeader);
  }
  if (typeof header.dhPubKeyB64 !== "string" || header.dhPubKeyB64.length < 16) {
    throw new Error(E2EE_V2_ERRORS.InvalidHeader);
  }
}

function ensureSendChain(state: DoubleRatchetState): DoubleRatchetState {
  if (state.sendChainKeyB64) return state;
  if (!state.dhRemotePubKeyB64) {
    throw new Error(E2EE_V2_ERRORS.MissingSendChain);
  }

  const nextDhSelf = makeDhPair();
  const root = b64ToBytes(state.rootKeyB64);
  const { nextRootKey, chainKey } = kdfRoot(
    root,
    dh(nextDhSelf.secretKeyB64, state.dhRemotePubKeyB64),
  );

  return {
    ...state,
    rootKeyB64: bytesToB64(nextRootKey),
    dhSelf: nextDhSelf,
    sendChainKeyB64: bytesToB64(chainKey),
    sendMessageNumber: 0,
    previousChainLength: state.recvMessageNumber,
  };
}

function advanceRecvChainTo(
  state: DoubleRatchetState,
  remoteDhPubKeyB64: string,
  targetMessageNumber: number,
): Readonly<{ nextState: DoubleRatchetState; messageKey: Uint8Array }> {
  if (!state.recvChainKeyB64) {
    throw new Error(E2EE_V2_ERRORS.MissingSendChain);
  }
  if (targetMessageNumber - state.recvMessageNumber > E2EE_V2.MAX_SKIP_GAP) {
    throw new Error(E2EE_V2_ERRORS.SkipWindowExceeded);
  }

  let nextChain = b64ToBytes(state.recvChainKeyB64);
  let recvN = state.recvMessageNumber;
  let skipped = state.skipped;
  let skippedOrder = state.skippedOrder;

  while (recvN < targetMessageNumber) {
    const out = kdfChain(nextChain);
    const keyId = computeSkippedKeyId(remoteDhPubKeyB64, recvN);
    const inserted = withSkippedInserted(
      skipped,
      skippedOrder,
      keyId,
      bytesToB64(out.messageKey),
    );
    skipped = inserted.skipped;
    skippedOrder = inserted.skippedOrder;
    nextChain = out.nextChainKey;
    recvN += 1;
  }

  const target = kdfChain(nextChain);

  return {
    messageKey: target.messageKey,
    nextState: {
      ...state,
      recvChainKeyB64: bytesToB64(target.nextChainKey),
      recvMessageNumber: targetMessageNumber + 1,
      skipped,
      skippedOrder,
    },
  };
}

function tryDecryptFromSkipped(
  state: DoubleRatchetState,
  remoteDhPubKeyB64: string,
  messageNumber: number,
): Readonly<{ nextState: DoubleRatchetState; messageKey: Uint8Array }> | null {
  const keyId = computeSkippedKeyId(remoteDhPubKeyB64, messageNumber);
  const existing = state.skipped[keyId];
  if (!existing) return null;

  const rest = { ...state.skipped };
  delete rest[keyId];
  const nextOrder = state.skippedOrder.filter((entry) => entry !== keyId);

  return {
    messageKey: b64ToBytes(existing),
    nextState: {
      ...state,
      skipped: rest,
      skippedOrder: nextOrder,
    },
  };
}

function applyDhRatchet(
  state: DoubleRatchetState,
  remoteDhPubKeyB64: string,
): DoubleRatchetState {
  const firstPass = kdfRoot(
    b64ToBytes(state.rootKeyB64),
    dh(state.dhSelf.secretKeyB64, remoteDhPubKeyB64),
  );

  const nextDhSelf = makeDhPair();
  const secondPass = kdfRoot(
    firstPass.nextRootKey,
    dh(nextDhSelf.secretKeyB64, remoteDhPubKeyB64),
  );

  return {
    ...state,
    rootKeyB64: bytesToB64(secondPass.nextRootKey),
    dhRemotePubKeyB64: remoteDhPubKeyB64,
    recvChainKeyB64: bytesToB64(firstPass.chainKey),
    recvMessageNumber: 0,
    dhSelf: nextDhSelf,
    sendChainKeyB64: bytesToB64(secondPass.chainKey),
    sendMessageNumber: 0,
    previousChainLength: state.sendMessageNumber,
  };
}

export function initializeAsInitiator(params: {
  localIdentitySkB64: string;
  localEphemeral: DHPair;
  remoteIdentityPkB64: string;
  remoteSignedPrekeyPkB64: string;
  sessionId?: string;
}): Readonly<{ state: DoubleRatchetState; handshake: E2eeHandshakeInitV2 }> {
  const dh1 = dh(params.localIdentitySkB64, params.remoteSignedPrekeyPkB64);
  const dh2 = dh(params.localEphemeral.secretKeyB64, params.remoteIdentityPkB64);
  const dh3 = dh(
    params.localEphemeral.secretKeyB64,
    params.remoteSignedPrekeyPkB64,
  );
  const seed = deriveSessionSeed([dh1, dh2, dh3]);

  const state: DoubleRatchetState = {
    sessionId: params.sessionId ?? randomSessionId(),
    rootKeyB64: bytesToB64(deriveInitialRoot(seed)),
    dhSelf: params.localEphemeral,
    dhRemotePubKeyB64: params.remoteSignedPrekeyPkB64,
    sendChainKeyB64: bytesToB64(deriveInitialSendChain(seed)),
    recvChainKeyB64: null,
    sendMessageNumber: 0,
    recvMessageNumber: 0,
    previousChainLength: 0,
    skipped: {},
    skippedOrder: [],
  };

  const handshake: E2eeHandshakeInitV2 = {
    initiatorIdentityBoxPkB64: bytesToB64(
      nacl.box.keyPair.fromSecretKey(b64ToBytes(params.localIdentitySkB64)).publicKey,
    ),
    initiatorEphemeralPubKeyB64: params.localEphemeral.publicKeyB64,
    recipientSignedPrekeyBoxPkB64: params.remoteSignedPrekeyPkB64,
  };

  return { state, handshake };
}

export function initializeAsResponderFromHandshake(params: {
  localIdentitySkB64: string;
  localSignedPrekey: DHPair;
  handshake: E2eeHandshakeInitV2;
  sessionId: string;
}): DoubleRatchetState {
  const dh1 = dh(
    params.localSignedPrekey.secretKeyB64,
    params.handshake.initiatorIdentityBoxPkB64,
  );
  const dh2 = dh(
    params.localIdentitySkB64,
    params.handshake.initiatorEphemeralPubKeyB64,
  );
  const dh3 = dh(
    params.localSignedPrekey.secretKeyB64,
    params.handshake.initiatorEphemeralPubKeyB64,
  );
  const seed = deriveSessionSeed([dh1, dh2, dh3]);

  return {
    sessionId: params.sessionId,
    rootKeyB64: bytesToB64(deriveInitialRoot(seed)),
    dhSelf: params.localSignedPrekey,
    dhRemotePubKeyB64: params.handshake.initiatorEphemeralPubKeyB64,
    sendChainKeyB64: null,
    recvChainKeyB64: bytesToB64(deriveInitialSendChain(seed)),
    sendMessageNumber: 0,
    recvMessageNumber: 0,
    previousChainLength: 0,
    skipped: {},
    skippedOrder: [],
  };
}

export function encryptRatchetMessage(params: {
  state: DoubleRatchetState;
  plaintext: string;
  associatedData: E2eeAssociatedDataV2;
  includeHandshake?: E2eeHandshakeInitV2;
}): Readonly<{ state: DoubleRatchetState; message: E2eeDoubleRatchetMessageV2 }> {
  const stateWithSend = ensureSendChain(params.state);
  if (!stateWithSend.sendChainKeyB64) {
    throw new Error(E2EE_V2_ERRORS.MissingSendChain);
  }

  const chainOut = kdfChain(b64ToBytes(stateWithSend.sendChainKeyB64));
  const nonce = nacl.randomBytes(nacl.secretbox.nonceLength);
  const key = deriveBoundMessageKey(chainOut.messageKey, params.associatedData);
  const ciphertext = nacl.secretbox(utf8ToBytes(params.plaintext), nonce, key);

  const header: E2eeDoubleRatchetHeaderV2 = {
    dhPubKeyB64: stateWithSend.dhSelf.publicKeyB64,
    previousChainLength: stateWithSend.previousChainLength,
    messageNumber: stateWithSend.sendMessageNumber,
  };

  const message: E2eeDoubleRatchetMessageV2 = {
    v: E2EE_V2.VERSION,
    suite: E2eeSuite.DoubleRatchetV2,
    sessionId: stateWithSend.sessionId,
    header,
    nonceB64: bytesToB64(nonce),
    ciphertextB64: bytesToB64(ciphertext),
    associatedData: params.associatedData,
    ...(params.includeHandshake ? { handshake: params.includeHandshake } : {}),
  };

  return {
    message,
    state: {
      ...stateWithSend,
      sendChainKeyB64: bytesToB64(chainOut.nextChainKey),
      sendMessageNumber: stateWithSend.sendMessageNumber + 1,
    },
  };
}

export function decryptRatchetMessage(params: {
  state: DoubleRatchetState;
  message: E2eeDoubleRatchetMessageV2;
  expectedAssociatedData: E2eeAssociatedDataV2;
}): Readonly<{ state: DoubleRatchetState; plaintext: string }> {
  validateHeader(params.message.header);
  if (params.message.v !== 2 || params.message.suite !== E2eeSuite.DoubleRatchetV2) {
    throw new Error(E2EE_V2_ERRORS.InvalidHeader);
  }
  if (params.message.associatedData.protocolVersion !== E2eeProtocolVersion.V2) {
    throw new Error(E2EE_V2_ERRORS.InvalidAssociatedData);
  }

  const expectedAd = canonicalizeAssociatedData(params.expectedAssociatedData);
  const receivedAd = canonicalizeAssociatedData(params.message.associatedData);
  if (expectedAd !== receivedAd) {
    throw new Error(E2EE_V2_ERRORS.InvalidAssociatedData);
  }

  const remoteDh = params.message.header.dhPubKeyB64;

  let state = params.state;
  const skipped = tryDecryptFromSkipped(
    state,
    remoteDh,
    params.message.header.messageNumber,
  );

  let messageKey: Uint8Array;
  if (skipped) {
    messageKey = skipped.messageKey;
    state = skipped.nextState;
  } else {
    if (state.dhRemotePubKeyB64 !== remoteDh) {
      state = applyDhRatchet(state, remoteDh);
    }

    const advanced = advanceRecvChainTo(
      state,
      remoteDh,
      params.message.header.messageNumber,
    );
    state = advanced.nextState;
    messageKey = advanced.messageKey;
  }

  const key = deriveBoundMessageKey(messageKey, params.message.associatedData);
  const plaintext = nacl.secretbox.open(
    b64ToBytes(params.message.ciphertextB64),
    b64ToBytes(params.message.nonceB64),
    key,
  );
  if (!plaintext) {
    throw new Error(E2EE_V2_ERRORS.ReplayOrTooOld);
  }

  return {
    state,
    plaintext: bytesToUtf8(plaintext),
  };
}

export function serializeState(state: DoubleRatchetState): string {
  return JSON.stringify(state);
}

export function deserializeState(raw: string | null): DoubleRatchetState | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<DoubleRatchetState>;
    if (!parsed || typeof parsed !== "object") return null;
    if (typeof parsed.sessionId !== "string") return null;
    if (typeof parsed.rootKeyB64 !== "string") return null;
    if (!parsed.dhSelf || typeof parsed.dhSelf.publicKeyB64 !== "string") {
      return null;
    }
    return {
      sessionId: parsed.sessionId,
      rootKeyB64: parsed.rootKeyB64,
      dhSelf: parsed.dhSelf,
      dhRemotePubKeyB64: parsed.dhRemotePubKeyB64 ?? null,
      sendChainKeyB64: parsed.sendChainKeyB64 ?? null,
      recvChainKeyB64: parsed.recvChainKeyB64 ?? null,
      sendMessageNumber: parsed.sendMessageNumber ?? 0,
      recvMessageNumber: parsed.recvMessageNumber ?? 0,
      previousChainLength: parsed.previousChainLength ?? 0,
      skipped: parsed.skipped ?? {},
      skippedOrder: parsed.skippedOrder ?? [],
    };
  } catch {
    return null;
  }
}

export function buildAssociatedData(params: {
  chatId: string;
  senderParticipantId: string;
  senderHandle: string;
  clientMessageId?: string;
  messageId?: string;
}): E2eeAssociatedDataV2 {
  return {
    chatId: params.chatId,
    protocolVersion: E2eeProtocolVersion.V2,
    senderParticipantId: params.senderParticipantId,
    senderHandle: params.senderHandle,
    ...(params.clientMessageId ? { clientMessageId: params.clientMessageId } : {}),
    ...(params.messageId ? { messageId: params.messageId } : {}),
  };
}
