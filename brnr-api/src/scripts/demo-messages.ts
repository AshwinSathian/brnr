import type { MessageEnvelope } from '@brnr/contracts';
import {
  MESSAGE_TTL_SEC,
  MessageBodyType,
  getLenBucket,
} from '@brnr/contracts';
import { NestFactory } from '@nestjs/core';
import 'reflect-metadata';
import { AppModule } from '../app.module';
import { MessageStoreService } from '../messages/message-store.service';

async function main() {
  const app = await NestFactory.createApplicationContext(AppModule, {
    logger: false, // avoid accidental logs; AppLogger is used explicitly in services
  });

  const store = app.get(MessageStoreService);

  const sampleBody = 'demo payload';
  const env: MessageEnvelope = {
    messageId: `m-${Date.now()}`,
    chatId: 'chat-1',
    senderDeviceId: 'device-1',
    createdAt: new Date().toISOString(),
    ttlSec: MESSAGE_TTL_SEC,
    bodyType: MessageBodyType.Plaintext,
    body: sampleBody,
    plaintextLenBucket: getLenBucket(sampleBody.length),
  };

  await store.putMessage(env);
  const afterPut = await store.sync(env.chatId, undefined, 50);

  const tomb = await store.deleteMessage(env.chatId, env.messageId, {
    requesterDeviceId: 'device-1',
  });
  const afterDel = await store.sync(env.chatId, undefined, 50);

  // Print metadata only (no body / ciphertext)

  console.log({
    put: { chatId: env.chatId, messageId: env.messageId },
    sync1: {
      messages: afterPut.messages.map((m) => ({
        chatId: m.chatId,
        messageId: m.messageId,
      })),
      tombstones: afterPut.tombstones,
    },
    delete: tomb,
    sync2: {
      messages: afterDel.messages.map((m) => ({
        chatId: m.chatId,
        messageId: m.messageId,
      })),
      tombstones: afterDel.tombstones,
    },
  });

  await app.close();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
