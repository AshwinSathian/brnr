import type {
  ChatId,
  ChatTtlOption,
  ClientHelloPayload,
  DeleteMessagePayload,
  DeviceKeyBundleV1,
  MessageEnvelope,
  MessageSeenPayloadV1,
  ParticipantId,
  PrekeyBundleRequestPayloadV2,
  PrekeyBundleResponsePayloadV2,
  SendMessagePayload,
  ServerHelloPayload,
  SyncPayload,
  TypingPayload,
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

const WS_BASE =
  import.meta.env.VITE_WS_BASE_URL ??
  import.meta.env.VITE_API_BASE_URL ??
  "";

type ConnectionStatus = "disconnected" | "connecting" | "connected" | "error";

export type DecryptedMessage = MessageEnvelope & {
  plaintext: string | null;
  burned?: boolean;
  sendFailed?: boolean;
  pending?: boolean;
};

export type ChatSessionState = {
  status: ConnectionStatus;
  messages: DecryptedMessage[];
  identity: WebIdentity | null;
  participantId: ParticipantId | null;
  isPeerTyping: boolean;
  peerSeenMessageId: string | null;
  participantJoinedAt: number | null;
  chatWiped: boolean;
};

const TYPING_STOP_DEBOUNCE_MS = 1500;

export function useChatSession(
  chatId: ChatId | null,
  opts?: { chatTtl?: ChatTtlOption },
) {
  const [state, setState] = useState<ChatSessionState>({
    status: "disconnected",
    messages: [],
    identity: null,
    participantId: null,
    isPeerTyping: false,
    peerSeenMessageId: null,
    participantJoinedAt: null,
    chatWiped: false,
  });

  const socketRef = useRef<Socket | null>(null);
  const peerBundleRef = useRef<DeviceKeyBundleV1 | null>(null);
  const identityRef = useRef<WebIdentity | null>(null);
  const participantIdRef = useRef<ParticipantId | null>(null);
  const typingTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const isTypingRef = useRef(false);

  const decryptEnvelope = useCallback(
    (envelope: MessageEnvelope): DecryptedMessage => {
      if (!identityRef.current || !chatId)
        return { ...envelope, plaintext: null };
      const plaintext = tryDecryptIncoming(chatId, envelope, identityRef.current);
      return { ...envelope, plaintext };
    },
    [chatId],
  );

  const requestPeerBundle = useCallback(
    (targetParticipantId: string) => {
      const socket = socketRef.current;
      const participantId = participantIdRef.current;
      if (!socket?.connected || !chatId || !participantId) return;
      const req: PrekeyBundleRequestPayloadV2 = {
        v: 2,
        chatId,
        requesterParticipantId: participantId,
        targetParticipantId: targetParticipantId as ParticipantId,
      };
      socket.emit(ChatEvents.PrekeyBundleRequest, req);
    },
    [chatId],
  );

  useEffect(() => {
    if (!chatId) return;

    const identity = getOrCreateIdentity();
    identityRef.current = identity;
    const participantId = identity.deviceId as ParticipantId;
    participantIdRef.current = participantId;
    initWebSession(identity, participantId);

    setState((s) => ({ ...s, identity, participantId, status: "connecting" }));

    const token = getAccessToken();
    const socket = io(`${WS_BASE}/chat`, {
      path: "/socket.io",
      transports: ["websocket"],
      auth: { token },
      reconnection: true,
      reconnectionAttempts: 10,
      reconnectionDelay: 1000,
      reconnectionDelayMax: 8000,
    });
    socketRef.current = socket;

    socket.on("connect", () => {
      const hello: ClientHelloPayload = {
        accessToken: token ?? "",
        deviceId: identity.deviceId,
        chatId,
        participantId,
        e2eeDeviceBundle: identity.bundle,
        ...(opts?.chatTtl ? { chatTtl: opts.chatTtl } : {}),
      };
      socket.emit(ChatEvents.ClientHello, hello);
    });

    socket.on(ChatEvents.ServerHello, (payload: ServerHelloPayload) => {
      setState((s) => ({ ...s, status: "connected" }));

      socket.emit(
        ChatEvents.PrekeyBundlePublish,
        buildPrekeyPublishPayload(chatId),
      );

      const peer = payload.roster.find(
        (p) => p.participantId !== participantId,
      );
      if (peer) {
        requestPeerBundle(peer.participantId);
      }

      const decrypted = (payload.sync as SyncPayload).messages.map(
        decryptEnvelope,
      );
      setState((s) => ({ ...s, messages: decrypted }));
    });

    socket.on(
      ChatEvents.PrekeyBundleResponse,
      (payload: PrekeyBundleResponsePayloadV2) => {
        if (payload.found && payload.bundle) {
          peerBundleRef.current = payload.bundle;
        }
      },
    );

    socket.on(ChatEvents.MessageCreated, (envelope: MessageEnvelope) => {
      if (
        !peerBundleRef.current &&
        envelope.senderDeviceId !== identity.deviceId
      ) {
        requestPeerBundle(envelope.senderDeviceId);
      }

      const decrypted = decryptEnvelope(envelope);

      setState((s) => {
        // Replace optimistic if clientMessageId matches
        const idx = s.messages.findIndex(
          (m) =>
            m.clientMessageId &&
            m.clientMessageId === envelope.clientMessageId &&
            m.senderDeviceId === identity.deviceId,
        );
        if (idx >= 0) {
          const optimistic = s.messages[idx];
          const next = [...s.messages];
          // Preserve the plaintext we already have — own messages sent as E2EE
          // cannot be self-decrypted from the server copy.
          next[idx] = {
            ...decrypted,
            plaintext: decrypted.plaintext ?? optimistic.plaintext,
            pending: false,
          };
          return { ...s, messages: next };
        }
        return { ...s, messages: [...s.messages, decrypted] };
      });
    });

    socket.on(
      ChatEvents.MessageDeleted,
      ({ messageId }: { messageId: UUID }) => {
        setState((s) => ({
          ...s,
          messages: s.messages.filter((m) => m.messageId !== messageId),
        }));
      },
    );

    socket.on(ChatEvents.ChatWiped, () => {
      setState((s) => ({ ...s, messages: [], chatWiped: true }));
    });

    socket.on(ChatEvents.ParticipantJoined, (payload) => {
      const joinedAt = payload?.participant?.joinedAt ?? Date.now();
      setState((s) => ({ ...s, participantJoinedAt: joinedAt }));
      // Re-publish our bundle so the new joiner can find us
      socket.emit(
        ChatEvents.PrekeyBundlePublish,
        buildPrekeyPublishPayload(chatId),
      );
      if (payload?.participant?.participantId) {
        requestPeerBundle(payload.participant.participantId);
      }
    });

    // Typing
    socket.on("chat:peer_typing_start", () => {
      setState((s) => ({ ...s, isPeerTyping: true }));
    });

    socket.on("chat:peer_typing_stop", () => {
      setState((s) => ({ ...s, isPeerTyping: false }));
    });

    // Read receipts (relayed server → client)
    socket.on("chat:message_seen", (payload: MessageSeenPayloadV1) => {
      setState((s) => ({ ...s, peerSeenMessageId: payload.messageId }));
    });

    socket.on(ChatEvents.Error, () => {
      setState((s) => ({ ...s, status: "error" }));
    });

    socket.on("disconnect", () => {
      setState((s) => ({
        ...s,
        status: "disconnected",
        isPeerTyping: false,
      }));
    });

    socket.on("connect_error", () => {
      setState((s) => ({ ...s, status: "error" }));
    });

    socket.on("reconnect", () => {
      const hello: ClientHelloPayload = {
        accessToken: getAccessToken() ?? "",
        deviceId: identity.deviceId,
        chatId,
        participantId,
        e2eeDeviceBundle: identity.bundle,
      };
      socket.emit(ChatEvents.ClientHello, hello);
    });

    return () => {
      socket.disconnect();
      socketRef.current = null;
      if (typingTimerRef.current) clearTimeout(typingTimerRef.current);
    };
  }, [chatId, decryptEnvelope, requestPeerBundle, opts?.chatTtl]);

  const sendMessage = useCallback(
    (
      text: string,
      opts?: { burnAfterReading?: boolean },
    ): void => {
      const socket = socketRef.current;
      if (!socket?.connected || !chatId || !identityRef.current) return;

      const clientMessageId = crypto.randomUUID() as UUID;
      const plaintextLen = text.length;
      const identity = identityRef.current;

      const encrypted = tryEncryptOutgoing(
        chatId,
        text,
        peerBundleRef.current,
        clientMessageId,
      );

      const deleteToken = crypto.randomUUID();

      const payload: SendMessagePayload = {
        chatId,
        clientMessageId,
        createdAt: new Date().toISOString(),
        plaintextLen,
        plaintextLenBucket: getLenBucket(plaintextLen),
        bodyType: encrypted ? encrypted.bodyType : MessageBodyType.Plaintext,
        body: encrypted ? encrypted.body : text,
        burnAfterReading: opts?.burnAfterReading,
        deleteTokenHash: undefined,
      };

      socket.emit(ChatEvents.SendMessage, payload);

      // Optimistic append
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
        pending: true,
        burnAfterReading: opts?.burnAfterReading,
      };
      setState((s) => ({ ...s, messages: [...s.messages, optimistic] }));
      void deleteToken;
    },
    [chatId],
  );

  const deleteMessage = useCallback(
    (messageId: UUID): void => {
      const socket = socketRef.current;
      if (!socket?.connected || !chatId) return;
      const payload: DeleteMessagePayload = { chatId, messageId };
      socket.emit(ChatEvents.DeleteMessage, payload);
      setState((s) => ({
        ...s,
        messages: s.messages.filter((m) => m.messageId !== messageId),
      }));
    },
    [chatId],
  );

  const panicWipe = useCallback((): void => {
    const socket = socketRef.current;
    if (!socket?.connected || !chatId) return;
    socket.emit(ChatEvents.PanicWipe, { chatId });
    setState((s) => ({ ...s, messages: [], chatWiped: true }));
  }, [chatId]);

  const disconnect = useCallback((): void => {
    socketRef.current?.disconnect();
    setState((s) => ({ ...s, status: "disconnected" }));
  }, []);

  const retryConnection = useCallback((): void => {
    const socket = socketRef.current;
    if (!socket) return;
    socket.connect();
    setState((s) => ({ ...s, status: "connecting" }));
  }, []);

  const typingStart = useCallback((): void => {
    const socket = socketRef.current;
    const participantId = participantIdRef.current;
    if (!socket?.connected || !chatId || !participantId) return;
    if (!isTypingRef.current) {
      isTypingRef.current = true;
      const payload: TypingPayload = { chatId, participantId };
      socket.emit(ChatEvents.TypingStart, payload);
    }
    if (typingTimerRef.current) clearTimeout(typingTimerRef.current);
    typingTimerRef.current = setTimeout(() => {
      typingStop();
    }, TYPING_STOP_DEBOUNCE_MS);
  }, [chatId]);

  const typingStop = useCallback((): void => {
    const socket = socketRef.current;
    const participantId = participantIdRef.current;
    if (!isTypingRef.current) return;
    isTypingRef.current = false;
    if (typingTimerRef.current) {
      clearTimeout(typingTimerRef.current);
      typingTimerRef.current = null;
    }
    if (socket?.connected && chatId && participantId) {
      const payload: TypingPayload = { chatId, participantId };
      socket.emit(ChatEvents.TypingStop, payload);
    }
  }, [chatId]);

  const sendReadReceipt = useCallback(
    (messageId: string): void => {
      const socket = socketRef.current;
      if (!socket?.connected || !chatId) return;
      const payload: MessageSeenPayloadV1 = {
        chatId,
        messageId,
        seenAt: new Date().toISOString(),
      };
      socket.emit(ChatEvents.MessageSeen, payload);
    },
    [chatId],
  );

  const burnMessage = useCallback(
    (messageId: string): void => {
      const socket = socketRef.current;
      if (!socket?.connected || !chatId) return;
      socket.emit(ChatEvents.MessageBurn, { chatId, messageId });
      setState((s) => ({
        ...s,
        messages: s.messages.filter((m) => m.messageId !== messageId),
      }));
    },
    [chatId],
  );

  return {
    state,
    sendMessage,
    deleteMessage,
    panicWipe,
    disconnect,
    retryConnection,
    typingStart,
    typingStop,
    sendReadReceipt,
    burnMessage,
  };
}
