import type {
  BlockChatRequestDto,
  ChatId,
  ChatTtlOption,
  ClientHelloPayload,
  DeleteMessagePayload,
  DeviceKeyBundleV1,
  MessageEnvelope,
  MessageSeenPayloadV1,
  NicknameUpdatedPayload,
  ParticipantId,
  PrekeyBundleRequestPayload,
  PrekeyBundleResponsePayload,
  ReportBundleRequestDto,
  ReportBundleResponseDto,
  ReportCategory,
  ReportedMessageDto,
  SendMessagePayload,
  ServerHelloPayload,
  SetNicknamePayload,
  SyncPayload,
  TypingPayload,
  UUID,
} from "@brnr/contracts";
import {
  ChatEvents,
  DevicePlatform,
  MessageBodyType,
  NICKNAME_MAX_LEN,
  parseBrnrReactionBody,
  REPORT_MAX_MESSAGES,
  REPORT_WINDOW_MS,
} from "@brnr/contracts";
import { plaintextByteLenBucket } from "@brnr/crypto";
import { useCallback, useEffect, useRef, useState } from "react";
import { io, type Socket } from "socket.io-client";
import { blockChat as blockChatApi, submitReport as submitReportApi } from "../api/chats";
import { getAccessToken } from "../api/client";
import { blockChatCodeLocally } from "../state/blockedChats";
import {
  acknowledgePeerIdentityChange as acknowledgePeerIdentityChangeInStore,
  buildPrekeyPublishPayload,
  cachePeerOtp,
  ensureOtpPoolReplenished,
  getIdentityConfidence,
  getOrCreateIdentity,
  initOtpStore,
  initWebSession,
  isPeerBlocked,
  observePeerBundle,
  tryDecryptIncoming,
  tryEncryptOutgoing,
  type IdentityConfidence,
  type WebIdentity,
} from "../crypto/webE2ee";

const WS_BASE =
  import.meta.env.VITE_WS_BASE_URL ??
  import.meta.env.VITE_API_BASE_URL ??
  "";

type ConnectionStatus = "disconnected" | "connecting" | "connected" | "error";

// Chat-scoped nickname, persisted in sessionStorage — same storage tier the
// double-ratchet session state already uses (see webE2ee.ts's module doc
// comment): must not outlive the chat's own ephemeral, per-tab lifetime.
function nicknameStorageKey(chatId: ChatId): string {
  return `brnr.web.nickname.${chatId}`;
}

function readStoredNickname(chatId: ChatId): string | null {
  try {
    return sessionStorage.getItem(nicknameStorageKey(chatId));
  } catch {
    return null;
  }
}

function writeStoredNickname(chatId: ChatId, nickname: string): void {
  try {
    if (nickname) sessionStorage.setItem(nicknameStorageKey(chatId), nickname);
    else sessionStorage.removeItem(nicknameStorageKey(chatId));
  } catch {
    // private browsing — nickname just won't survive a same-tab reconnect.
  }
}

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
  /**
   * True once this chat's rendezvous has been frozen by a block — either
   * this device blocked it, or the peer did (learned via ChatEvents.Error
   * "CHAT_FROZEN"), or a reconnect attempt hit an already-frozen chat.
   */
  chatFrozen: boolean;
  peerIdentitySignPkB64: string | null;
  reactions: Map<string, string[]>;
  /** P5: ISO expiry time for this chat; null = session-only */
  expiresAt: string | null;
  /** D4: timestamp of last event from peer */
  lastPeerActivity: number;
  /** D4: true when peer was active in the last 30s */
  peerActiveRecently: boolean;
  /** P6: last error code from server */
  lastErrorCode: string | null;
  /**
   * True when the peer's pinned identity key changed and hasn't been
   * explicitly re-verified yet (OQ4). Sending is refused at the crypto
   * layer while this is true — see acknowledgePeerIdentityChange().
   */
  peerIdentityBlocked: boolean;
  /**
   * Whether this session's device identity was recognized from a prior
   * visit, freshly minted, or IndexedDB is unusable in this browser context.
   * Null until getOrCreateIdentity() resolves.
   */
  identityConfidence: IdentityConfidence | null;
  /** Chat-scoped nickname the local user set for themselves in this chat, if any. */
  myNickname: string | null;
  /** Chat-scoped nickname the peer set for themselves in this chat, if any. */
  peerNickname: string | null;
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
    chatFrozen: false,
    peerIdentitySignPkB64: null,
    reactions: new Map(),
    expiresAt: null,
    lastPeerActivity: 0,
    peerActiveRecently: false,
    lastErrorCode: null,
    peerIdentityBlocked: false,
    identityConfidence: null,
    myNickname: null,
    peerNickname: null,
  });

  const socketRef = useRef<Socket | null>(null);
  const peerBundleRef = useRef<DeviceKeyBundleV1 | null>(null);
  const peerParticipantIdRef = useRef<ParticipantId | null>(null);
  const identityRef = useRef<WebIdentity | null>(null);
  const participantIdRef = useRef<ParticipantId | null>(null);
  const typingTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const isTypingRef = useRef(false);

  const decryptEnvelope = useCallback(
    (envelope: MessageEnvelope): DecryptedMessage => {
      if (!identityRef.current || !chatId)
        return { ...envelope, plaintext: null };
      const plaintext = tryDecryptIncoming(
        chatId,
        envelope,
        identityRef.current,
        peerParticipantIdRef.current,
      );
      return { ...envelope, plaintext };
    },
    [chatId],
  );

  const requestPeerBundle = useCallback(
    (targetParticipantId: string) => {
      const socket = socketRef.current;
      const participantId = participantIdRef.current;
      if (!socket?.connected || !chatId || !participantId) return;
      const req: PrekeyBundleRequestPayload = {
        v: 1,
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
    let cancelled = false;

    void (async () => {
      const identity = await getOrCreateIdentity();
      if (cancelled) return;
      await initOtpStore();
      if (cancelled) return;

      identityRef.current = identity;
      const participantId = identity.deviceId as ParticipantId;
      participantIdRef.current = participantId;
      initWebSession(identity, participantId);

      setState((s) => ({
        ...s,
        identity,
        participantId,
        status: "connecting",
        identityConfidence: getIdentityConfidence(),
        myNickname: readStoredNickname(chatId),
      }));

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
      if (cancelled) {
        socket.disconnect();
        return;
      }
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
        // Bootstrap the one-time-prekey pool for the 4-DH X3DH upgrade
        // (Phase 3). Best-effort: if the pool is already healthy this is a
        // no-op; if it isn't, a fresh batch is generated and published.
        void ensureOtpPoolReplenished(chatId, participantId, (event, p) =>
          socket.emit(event, p),
        );

        const peer = payload.roster.find(
          (p) => p.participantId !== participantId,
        );
        // Server-attested roster is the trusted source for the peer's
        // participantId — used to validate incoming messages' associated
        // data (see tryDecryptIncoming), never the message body's own claim.
        peerParticipantIdRef.current = peer?.participantId ?? null;
        if (peer) {
          requestPeerBundle(peer.participantId);
        }

        const decrypted = (payload.sync as SyncPayload).messages.map(
          decryptEnvelope,
        );
        setState((s) => ({
          ...s,
          messages: decrypted,
          peerNickname: peer?.nickname ?? null,
        }));

        // A rejoin's fresh roster entry never carries a nickname the server
        // doesn't already know about locally — re-emitting here is what
        // covers the case where the participant's prior roster entry
        // expired/was purged. Idempotent and cheap otherwise.
        const storedNickname = readStoredNickname(chatId);
        if (storedNickname) {
          const nicknamePayload: SetNicknamePayload = {
            chatId,
            participantId,
            nickname: storedNickname,
          };
          socket.emit(ChatEvents.SetNickname, nicknamePayload);
        }
      });

      socket.on(
        ChatEvents.PrekeyBundleResponse,
        (payload: PrekeyBundleResponsePayload) => {
          if (!payload.found || !payload.bundle) return;
          const targetParticipantId = payload.targetParticipantId;
          const bundle = payload.bundle;

          void observePeerBundle(chatId, targetParticipantId, bundle).then(
            (result) => {
              if (cancelled) return;
              if (!result.verified) {
                // Tampered / invalid signature — never trust this bundle,
                // and never fold an OTP paired with it into a session.
                return;
              }
              peerBundleRef.current = bundle;
              peerParticipantIdRef.current = targetParticipantId;
              // Cache the peer's one-time prekey (if the server had one) so
              // the next fresh v3 session with this device folds it into a
              // 4-DH handshake instead of falling back to 3-DH.
              cachePeerOtp(
                bundle.deviceId,
                payload.otpPubKeyB64 && payload.otpKeyId
                  ? { otpKeyId: payload.otpKeyId, otpPubKeyB64: payload.otpPubKeyB64 }
                  : null,
              );
              setState((s) => ({
                ...s,
                peerIdentitySignPkB64: bundle.identitySignPkB64,
                peerIdentityBlocked: result.blocked,
              }));
            },
          );
        },
      );

      socket.on(ChatEvents.MessageCreated, (envelope: MessageEnvelope) => {
        const isPeerMsg = envelope.senderDeviceId !== identity.deviceId;

        if (!peerBundleRef.current && isPeerMsg) {
          requestPeerBundle(envelope.senderDeviceId);
        }

        // D4: track peer activity
        if (isPeerMsg) {
          const now = Date.now();
          setState((s) => ({ ...s, lastPeerActivity: now, peerActiveRecently: true }));
        }

        const decrypted = decryptEnvelope(envelope);

        // Check if this is an emoji reaction tunnelled through E2EE
        if (decrypted.plaintext !== null) {
          const reaction = parseBrnrReactionBody(decrypted.plaintext);
          if (reaction !== null) {
            const { emoji, targetMessageId } = reaction._brnrReaction;
            setState((s) => {
              const next = new Map(s.reactions);
              const existing = next.get(targetMessageId) ?? [];
              next.set(targetMessageId, [...existing, emoji]);
              return { ...s, reactions: next };
            });
            return;
          }
        }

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
        // A new peer joining is also a natural point to top up the OTP pool
        // (best-effort — only actually publishes when below the watermark).
        void ensureOtpPoolReplenished(chatId, participantId, (event, p) =>
          socket.emit(event, p),
        );
        if (payload?.participant?.participantId) {
          peerParticipantIdRef.current = payload.participant.participantId;
          requestPeerBundle(payload.participant.participantId);
          if (payload.participant.nickname) {
            setState((s) => ({ ...s, peerNickname: payload.participant.nickname ?? null }));
          }
        }
      });

      socket.on(
        ChatEvents.NicknameUpdated,
        (payload: NicknameUpdatedPayload) => {
          if (payload.participantId === participantIdRef.current) {
            setState((s) => ({ ...s, myNickname: payload.nickname || null }));
          } else if (payload.participantId === peerParticipantIdRef.current) {
            setState((s) => ({ ...s, peerNickname: payload.nickname || null }));
          }
        },
      );

      // Typing + D4 peer activity tracking
      socket.on("chat:peer_typing_start", () => {
        const now = Date.now();
        setState((s) => ({ ...s, isPeerTyping: true, lastPeerActivity: now, peerActiveRecently: true }));
      });

      socket.on("chat:peer_typing_stop", () => {
        setState((s) => ({ ...s, isPeerTyping: false }));
      });

      // Read receipts (relayed server → client) — also count as peer activity (D4)
      socket.on("chat:message_seen", (payload: MessageSeenPayloadV1) => {
        const now = Date.now();
        setState((s) => ({ ...s, peerSeenMessageId: payload.messageId, lastPeerActivity: now, peerActiveRecently: true }));
      });

      socket.on(ChatEvents.Error, (payload: { code?: string } | undefined) => {
        const code = payload?.code ?? null;
        if (code === "CHAT_FROZEN") {
          // Either the peer blocked this chat, or a (re)join hit a code
          // that was already frozen — same terminal state either way, no
          // abrupt navigation-away, mirrors chatWiped's "state flag → UI"
          // pattern rather than the generic connection-error path.
          setState((s) => ({ ...s, chatFrozen: true, status: "disconnected" }));
          return;
        }
        setState((s) => ({ ...s, status: "error", lastErrorCode: code }));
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
    })();

    return () => {
      cancelled = true;
      socketRef.current?.disconnect();
      socketRef.current = null;
      if (typingTimerRef.current) clearTimeout(typingTimerRef.current);
    };
  }, [chatId, decryptEnvelope, requestPeerBundle, opts?.chatTtl]);

  // D4: Recalculate peerActiveRecently on a 5s tick
  useEffect(() => {
    const timer = setInterval(() => {
      setState((s) => ({
        ...s,
        peerActiveRecently: s.lastPeerActivity > 0 && Date.now() - s.lastPeerActivity < 30_000,
      }));
    }, 5_000);
    return () => clearInterval(timer);
  }, []);

  const sendMessage = useCallback(
    (
      text: string,
      opts?: { burnAfterReading?: boolean },
    ): void => {
      const socket = socketRef.current;
      if (!socket?.connected || !chatId || !identityRef.current) return;

      const peerParticipantId = peerParticipantIdRef.current;
      if (peerParticipantId && isPeerBlocked(chatId, peerParticipantId)) {
        // OQ4: peer identity changed and hasn't been re-verified — refuse to
        // send entirely rather than falling back to a plaintext message.
        setState((s) => ({ ...s, peerIdentityBlocked: true }));
        return;
      }

      const clientMessageId = crypto.randomUUID() as UUID;
      const identity = identityRef.current;

      const encrypted = tryEncryptOutgoing(
        chatId,
        text,
        peerBundleRef.current,
        peerParticipantId,
        clientMessageId,
      );

      const deleteToken = crypto.randomUUID();

      const payload: SendMessagePayload = {
        chatId,
        clientMessageId,
        createdAt: new Date().toISOString(),
        plaintextLenBucket: plaintextByteLenBucket(text),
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

  const sendReaction = useCallback(
    (emoji: string, targetMessageId: string): void => {
      const socket = socketRef.current;
      if (!socket?.connected || !chatId || !identityRef.current) return;

      const peerParticipantId = peerParticipantIdRef.current;
      if (peerParticipantId && isPeerBlocked(chatId, peerParticipantId)) {
        setState((s) => ({ ...s, peerIdentityBlocked: true }));
        return;
      }

      const body = JSON.stringify({ _brnrReaction: { emoji, targetMessageId } });
      const clientMessageId = crypto.randomUUID() as UUID;

      const encrypted = tryEncryptOutgoing(
        chatId,
        body,
        peerBundleRef.current,
        peerParticipantId,
        clientMessageId,
      );

      const payload: SendMessagePayload = {
        chatId,
        clientMessageId,
        createdAt: new Date().toISOString(),
        plaintextLenBucket: plaintextByteLenBucket(body),
        bodyType: encrypted ? encrypted.bodyType : MessageBodyType.Plaintext,
        body: encrypted ? encrypted.body : body,
      };

      socket.emit(ChatEvents.SendMessage, payload);

      // Optimistically add our own reaction to state
      setState((s) => {
        const next = new Map(s.reactions);
        const existing = next.get(targetMessageId) ?? [];
        next.set(targetMessageId, [...existing, emoji]);
        return { ...s, reactions: next };
      });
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
    const nonce = crypto.randomUUID();
    socket.emit(ChatEvents.PanicWipe, { chatId, nonce });
    setState((s) => ({ ...s, messages: [], chatWiped: true }));
  }, [chatId]);

  // §3.1 report bundle: "the flagged message(s) plus up to the last 20
  // messages (or 10 minutes, whichever is smaller) of that chat's
  // already-decrypted local history". Reads only from local `messages`
  // state — never re-derives anything from ciphertext, and skips any
  // message this device never managed to decrypt.
  const getReportableMessages = useCallback((): ReportedMessageDto[] => {
    const myDeviceId = identityRef.current?.deviceId ?? null;
    const peerParticipantId = peerParticipantIdRef.current;
    const cutoff = Date.now() - REPORT_WINDOW_MS;

    const eligible: ReportedMessageDto[] = [];
    for (const m of state.messages) {
      if (!m.plaintext) continue;
      const sentAtMs = new Date(m.createdAt).getTime();
      if (!Number.isFinite(sentAtMs) || sentAtMs < cutoff) continue;
      const senderParticipantId =
        myDeviceId && m.senderDeviceId === myDeviceId
          ? (myDeviceId as ParticipantId)
          : peerParticipantId;
      if (!senderParticipantId) continue;
      eligible.push({
        senderParticipantId,
        plaintext: m.plaintext,
        sentAt: new Date(sentAtMs).toISOString(),
      });
    }
    return eligible.slice(-REPORT_MAX_MESSAGES);
  }, [state.messages]);

  // Takes an explicit `messages` bundle (rather than re-assembling from
  // current state) so the UI can show a preview and guarantee the bytes
  // sent on confirm are exactly the bytes the user reviewed.
  const sendReport = useCallback(
    (
      category: ReportCategory,
      messages: ReportedMessageDto[],
      note?: string,
    ): Promise<ReportBundleResponseDto> => {
      if (!chatId) return Promise.reject(new Error("NO_ACTIVE_CHAT"));
      const dto: ReportBundleRequestDto = {
        category,
        messages,
        note,
        devicePlatform: DevicePlatform.Web,
      };
      return submitReportApi(chatId, dto);
    },
    [chatId],
  );

  // §3.2 block: freeze the server-side rendezvous, then also record the
  // local device block-list entry — the local write is what stops *this*
  // device from ever rejoining via this code again, independent of the
  // server-side freeze which only disconnects the current sockets.
  const blockCurrentChat = useCallback(async (): Promise<void> => {
    if (!chatId || !participantIdRef.current || !identityRef.current) return;
    const dto: BlockChatRequestDto = {
      participantId: participantIdRef.current,
      deviceId: identityRef.current.deviceId,
    };
    await blockChatApi(chatId, dto);
    await blockChatCodeLocally(chatId);
    socketRef.current?.disconnect();
    setState((s) => ({ ...s, chatFrozen: true, status: "disconnected" }));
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
  }, [chatId, typingStop]);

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

  // Chat-scoped nickname — ephemeral (sessionStorage, not IndexedDB), no
  // crypto role, never linked across chats. Setting it to "" clears it.
  const setNickname = useCallback(
    (nickname: string): void => {
      const socket = socketRef.current;
      const participantId = participantIdRef.current;
      if (!chatId || !participantId) return;

      const trimmed = nickname.trim().slice(0, NICKNAME_MAX_LEN);
      writeStoredNickname(chatId, trimmed);
      setState((s) => ({ ...s, myNickname: trimmed || null }));

      if (!socket?.connected) return;
      const payload: SetNicknamePayload = {
        chatId,
        participantId,
        nickname: trimmed,
      };
      socket.emit(ChatEvents.SetNickname, payload);
    },
    [chatId],
  );

  // OQ4: explicit user acknowledgement that the peer's new identity key has
  // been re-verified (e.g. safety number compared out of band). Clears the
  // send block for this chat+participant.
  const acknowledgePeerIdentityChange = useCallback((): void => {
    const peerParticipantId = peerParticipantIdRef.current;
    if (!chatId || !peerParticipantId) return;
    void acknowledgePeerIdentityChangeInStore(chatId, peerParticipantId).then(() => {
      setState((s) => ({ ...s, peerIdentityBlocked: false }));
    });
  }, [chatId]);

  return {
    state,
    sendMessage,
    sendReaction,
    deleteMessage,
    panicWipe,
    disconnect,
    retryConnection,
    typingStart,
    typingStop,
    sendReadReceipt,
    burnMessage,
    acknowledgePeerIdentityChange,
    getReportableMessages,
    sendReport,
    blockCurrentChat,
    setNickname,
  };
}
