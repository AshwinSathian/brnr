import {
  ChatEvents,
  MESSAGE_TTL_SEC,
  MessageBodyType,
  getLenBucket,
  type DeleteEnvelope,
  type DeleteMessageAck,
  type ErrorPayload,
  type MessageEnvelope,
  type SendMessageAck,
  type ServerHelloPayload,
} from '@brnr/contracts';
import { randomUUID } from 'crypto';
import { io } from 'socket.io-client';

const required = (k: string): string => {
  const v = process.env[k];
  if (!v) throw new Error(`Missing env ${k}`);
  return v;
};

const toError = (e: unknown): Error =>
  e instanceof Error
    ? e
    : new Error(typeof e === 'string' ? e : 'Unknown error');

async function main() {
  const baseUrl = process.env.API_BASE_URL ?? 'http://localhost:3000';
  const accessToken = required('ACCESS_TOKEN');
  const deviceId = required('DEVICE_ID');
  const chatId = required('CHAT_ID');
  const participantId =
    process.env.PARTICIPANT_ID ?? randomUUID().replace(/-/g, '');

  const socket = io(`${baseUrl}/chat`, { transports: ['websocket'] });

  socket.on(ChatEvents.Error, (p: ErrorPayload) => {
    console.log({ event: ChatEvents.Error, code: p.code });
  });

  socket.on(ChatEvents.ServerHello, (p: ServerHelloPayload) => {
    console.log({ event: ChatEvents.ServerHello, ...p });
  });

  socket.on(ChatEvents.MessageCreated, (m: MessageEnvelope) => {
    console.log({
      event: ChatEvents.MessageCreated,
      chatId: m.chatId,
      messageId: m.messageId,
      senderDeviceId: m.senderDeviceId,
      createdAt: m.createdAt,
      ttlSec: m.ttlSec,
      hasBody: typeof m.body === 'string' && m.body.length > 0,
    });
  });

  socket.on(ChatEvents.MessageDeleted, (t: DeleteEnvelope) => {
    console.log({
      event: ChatEvents.MessageDeleted,
      chatId: t.chatId,
      messageId: t.messageId,
      requesterDeviceId: t.requesterDeviceId,
      deletedAt: t.deletedAt,
    });
  });

  await new Promise<void>((resolve) => socket.on('connect', () => resolve()));

  socket.emit(ChatEvents.ClientHello, {
    accessToken,
    deviceId,
    chatId,
    participantId,
  });

  const bodyText = 'demo message';

  const sendAck = await new Promise<SendMessageAck>((resolve, reject) => {
    socket.timeout(5000).emit(
      ChatEvents.SendMessage,
      {
        chatId,
        clientMessageId: randomUUID(),
        createdAt: new Date().toISOString(),
        plaintextLenBucket: getLenBucket(bodyText.length),
        bodyType: MessageBodyType.Plaintext,
        body: bodyText,
      },
      (err: unknown, res: SendMessageAck) => {
        if (err) return reject(toError(err));
        return resolve(res);
      },
    );
  });

  console.log({ event: 'ack_send', ...sendAck, expectedTtl: MESSAGE_TTL_SEC });

  const delAck = await new Promise<DeleteMessageAck>((resolve, reject) => {
    socket
      .timeout(5000)
      .emit(
        ChatEvents.DeleteMessage,
        { chatId, messageId: sendAck.messageId },
        (err: unknown, res: DeleteMessageAck) => {
          if (err) return reject(toError(err));
          return resolve(res);
        },
      );
  });

  console.log({ event: 'ack_delete', ...delAck });

  socket.disconnect();
}

main().catch((e) => {
  console.error(toError(e));
  process.exit(1);
});
