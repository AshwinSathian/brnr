import { Injectable } from '@nestjs/common';

type Binding = { socketId: string; chatId: string; participantId: string };

const pkey = (chatId: string, participantId: string) =>
  `${chatId}:${participantId}`;

/**
 * Live sockets per chat and participant, in this process.
 * ponytail: in-memory, so presence and grace assume one API process; move to Redis
 * (or the socket.io adapter's fetchSockets) before running more than one.
 */
@Injectable()
export class PresenceRegistry {
  private readonly byChat = new Map<string, Set<string>>();
  private readonly byParticipant = new Map<string, Set<string>>();
  private readonly bySocket = new Map<string, Binding>();

  /** True when this is the participant's first live socket (offline → online). */
  register(b: Binding): boolean {
    this.bySocket.set(b.socketId, b);
    const chat = this.byChat.get(b.chatId) ?? new Set<string>();
    chat.add(b.socketId);
    this.byChat.set(b.chatId, chat);
    const k = pkey(b.chatId, b.participantId);
    const mine = this.byParticipant.get(k) ?? new Set<string>();
    mine.add(b.socketId);
    this.byParticipant.set(k, mine);
    return mine.size === 1;
  }

  /** What the socket was bound to, and whether it was the participant's or chat's last one. */
  unregister(
    socketId: string,
  ): (Binding & { participantOffline: boolean; chatEmpty: boolean }) | null {
    const b = this.bySocket.get(socketId);
    if (!b) return null;
    this.bySocket.delete(socketId);
    const chat = this.byChat.get(b.chatId);
    chat?.delete(socketId);
    if (chat?.size === 0) this.byChat.delete(b.chatId);
    const k = pkey(b.chatId, b.participantId);
    const mine = this.byParticipant.get(k);
    mine?.delete(socketId);
    if (mine?.size === 0) this.byParticipant.delete(k);
    return {
      ...b,
      participantOffline: !this.byParticipant.has(k),
      chatEmpty: !this.byChat.has(b.chatId),
    };
  }

  isOnline(chatId: string, participantId: string): boolean {
    return this.byParticipant.has(pkey(chatId, participantId));
  }

  socketIds(chatId: string, participantId: string): string[] {
    return [...(this.byParticipant.get(pkey(chatId, participantId)) ?? [])];
  }

  chatSocketCount(chatId: string): number {
    return this.byChat.get(chatId)?.size ?? 0;
  }
}
