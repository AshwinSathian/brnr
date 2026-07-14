import type { BlockChatResponseDto } from '@brnr/contracts';
import { ForbiddenException, Injectable } from '@nestjs/common';
import { AppLogger } from '../common/logger/logger.service';
import { MessageStoreService } from '../messages/message-store.service';
import { ChatRosterRepo } from '../presence/chat-roster.repo';
import { ChatGateway } from './chat.gateway';

@Injectable()
export class BlockService {
  constructor(
    private readonly store: MessageStoreService,
    private readonly roster: ChatRosterRepo,
    private readonly gateway: ChatGateway,
    private readonly logger: AppLogger,
  ) {}

  /**
   * Freezes a chat's rendezvous so it can never be rejoined, then
   * force-disconnects every other live socket in the room. BRNR has no
   * persistent identity to block a *person* — only a chat code to freeze.
   * See docs/relaunch/02-trust-safety-compliance.md §3.2.
   */
  async block(
    chatId: string,
    callerUserId: string,
    participantId: string,
  ): Promise<BlockChatResponseDto> {
    const entry = await this.roster.getByParticipantId(chatId, participantId);
    if (!entry || entry.userId !== callerUserId) {
      // Never confirm/deny chat existence to a caller who isn't in it.
      throw new ForbiddenException('Not a participant of this chat');
    }

    await this.store.freezeChat(chatId);
    await this.gateway.disconnectRoomExcept(chatId, participantId);

    this.logger.warn('chat_blocked', {
      chatId,
      requesterParticipantId: participantId,
    });

    return { ok: true };
  }
}
