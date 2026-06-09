import type {
  ChatId,
  ClientHelloPayload,
  DeviceKeyBundleV1,
  MessageEnvelope,
  ParticipantId,
  PrekeyBundleRequestPayloadV2,
  PrekeyBundleResponsePayloadV2,
  SendMessagePayload,
  ServerHelloPayload,
  SyncPayload,
  UUID,
} from "@brnr/contracts";
import {
  ChatEvents,
  MessageBodyType,
  getLenBucket,
} from "@brnr/contracts";
import { useCallback, useEffect, useRef, useState } from "react";
import { io, type Socket } from "socket.io-client";
import { getAccessToken } from "../api/client";
import {
  buildPrekeyPublishPayload,
  getOrCreateIdentity,
  initWebSession,
  tryDecryptIncoming,
  tryEncryptOutgoing,
  type WebIdentity,
} from "../crypto/webE2ee";

const WS_BASE = import.meta.env.VITE_WS_BASE_URL ?? import.meta.env.VITE_API_BASE_URL ?? "";

type ConnectionStatus = "disconnected" | "connecting" | "connected" | "error";

export type DecryptedMessage = MessageEnvelope & {
  plaintext: string | null;
};

export type ChatSessionState = {
  status: ConnectionStatus;
  messages: DecryptedMessage[];
  identity: WebIdentity | null;
  participantId: ParticipantId | null;
};

export function useChatSession(chatId: ChatId | null) {
  const [state, setState] = useState<ChatSessionState>({
    status: "disconnected",
    messages: [],
    identity: null,
    participantId: null,
  });

  const socketRef = useRef<Socket | null>(null);
  const peerBundleRef = useRef<DeviceKeyBundleV1 | null>(null);
  const identityRef = useRef<WebIdentity | null>(null);

  const decryptEnvelope = useCallback(
    (envelope: MessageEnvelope): DecryptedMessage => {
      if (!identityRef.current || !chatId) return { ...envelope, plaintext: null };
      const plaintext = tryDecryptIncoming(chatId, envelope, identityRef.current);
      return { ...envelope, plaintext };
    },
    [chatId],
  );

  useEffect(() => {
    if (!chatId) return;

    const identity = getOrCreateIdentity();
    identityRef.current = identity;

    const participantId = identity.deviceId as ParticipantId;
    initWebSession(identity, participantId);

    setState((s) => ({ ...s, identity, participantId, status: "connecting" }));

    const token = getAccessToken();
    const socket = io(WS_BASE, {
      transports: ["websocket"],
      auth: { token },
      reconnectionAttempts: 3,
    });
    socketRef.current = socket;

    socket.on("connect", () => {
      const hello: ClientHelloPayload = {
        accessToken: token ?? "",
        deviceId: identity.deviceId,
        chatId,
        participantId,
        e2eeDeviceBundle: identity.bundle,
      };
      socket.emit(ChatEvents.ClientHello, hello);
    });

    socket.on(ChatEvents.ServerHello, (payload: ServerHelloPayload) => {
      setState((s) => ({ ...s, status: "connected" }));

      // Publish our prekey bundle so the peer can initiate E2EE
      socket.emit(
        ChatEvents.PrekeyBundlePublish,
        buildPrekeyPublishPayload(chatId),
      );

      // Request peer's bundle if roster has someone else
      const peer = payload.roster.find((p) => p.participantId !== participantId);
      if (peer) {
        const req: PrekeyBundleRequestPayloadV2 = {
          v: 2,
          chatId,
          requesterParticipantId: participantId,
          targetParticipantId: peer.participantId,
        };
        socket.emit(ChatEvents.PrekeyBundleRequest, req);
      }

      // Decrypt sync messages
      const decrypted = (payload.sync as SyncPayload).messages.map(decryptEnvelope);
      setState((s) => ({ ...s, messages: decrypted }));
    });

    socket.on(ChatEvents.PrekeyBundleResponse, (payload: PrekeyBundleResponsePayloadV2) => {
      if (payload.found && payload.bundle) {
        peerBundleRef.current = payload.bundle;
      }
    });

    socket.on(ChatEvents.MessageCreated, (envelope: MessageEnvelope) => {
      // If we don't have the peer bundle yet, request it
      if (!peerBundleRef.current && envelope.senderDeviceId !== identity.deviceId) {
        const req: PrekeyBundleRequestPayloadV2 = {
          v: 2,
          chatId,
          requesterParticipantId: participantId,
          targetParticipantId: envelope.senderDeviceId as ParticipantId,
        };
        socket.emit(ChatEvents.PrekeyBundleRequest, req);
      }

      setState((s) => ({
        ...s,
        messages: [...s.messages, decryptEnvelope(envelope)],
      }));
    });

    socket.on(ChatEvents.MessageDeleted, ({ messageId }: { messageId: UUID }) => {
      setState((s) => ({
        ...s,
        messages: s.messages.filter((m) => m.messageId !== messageId),
      }));
    });

    socket.on(ChatEvents.ParticipantJoined, () => {
      // Request their prekey bundle
      socket.emit(ChatEvents.PrekeyBundleRequest, {
        v: 2,
        chatId,
        requesterParticipantId: participantId,
        targetParticipantId: "__unknown__",
      } as PrekeyBundleRequestPayloadV2);
    });

    socket.on(ChatEvents.Error, () => {
      setState((s) => ({ ...s, status: "error" }));
    });

    socket.on("disconnect", () => {
      setState((s) => ({ ...s, status: "disconnected" }));
    });

    socket.on("connect_error", () => {
      setState((s) => ({ ...s, status: "error" }));
    });

    return () => {
      socket.disconnect();
      socketRef.current = null;
    };
  }, [chatId, decryptEnvelope]);

  const sendMessage = useCallback(
    (text: string): void => {
      const socket = socketRef.current;
      if (!socket?.connected || !chatId || !identityRef.current) return;

      const clientMessageId = crypto.randomUUID() as UUID;
      const plaintextLen = text.length;

      const encrypted = tryEncryptOutgoing(
        chatId,
        text,
        peerBundleRef.current,
        clientMessageId,
      );

      const payload: SendMessagePayload = {
        chatId,
        clientMessageId,
        createdAt: new Date().toISOString(),
        plaintextLen,
        plaintextLenBucket: getLenBucket(plaintextLen),
        bodyType: encrypted ? encrypted.bodyType : MessageBodyType.Plaintext,
        body: encrypted ? encrypted.body : text,
      };

      socket.emit(ChatEvents.SendMessage, payload);

      // Optimistic local append
      const identity = identityRef.current;
      const optimistic: DecryptedMessage = {
        messageId: clientMessageId,
        chatId,
        senderDeviceId: identity.deviceId,
        createdAt: payload.createdAt,
        ttlSec: 86400,
        bodyType: payload.bodyType ?? MessageBodyType.Plaintext,
        body: payload.body,
        clientMessageId,
        plaintext: text,
      };
      setState((s) => ({ ...s, messages: [...s.messages, optimistic] }));
    },
    [chatId],
  );

  return { state, sendMessage };
}
