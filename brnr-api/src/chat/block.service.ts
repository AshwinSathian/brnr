import type {
  BlockChatRequestDto,
  BlockChatResponseDto,
} from '@brnr/contracts';
import { CHAT_ID_REGEX } from '@brnr/contracts';
import { ForbiddenException, Injectable } from '@nestjs/common';
import { AppLogger } from '../common/logger/logger.service';
import { ChatGateway } from './chat.gateway';
import { SeatsRepo } from './seats.repo';

@Injectable()
export class BlockService {
  constructor(
    private readonly seats: SeatsRepo,
    private readonly gateway: ChatGateway,
    private readonly logger: AppLogger,
  ) {}

  /**
   * Ends the chat for both seats ("frozen"): no one can rejoin with its code. BRNR has no
   * identity to block a person, only a chat to close. Authorised by the caller's seat
   * secret (G1); anyone else gets the same 403, so a code alone confirms nothing.
   */
  async block(dto: BlockChatRequestDto): Promise<BlockChatResponseDto> {
    const seat = CHAT_ID_REGEX.test(dto.code)
      ? await this.seats.findBySecret(dto.code, dto.seatSecret)
      : null;
    if (!seat) throw new ForbiddenException('Not a participant of this chat');
    if (await this.gateway.endChat(dto.code, 'frozen', seat.participantId))
      await this.gateway.notifyEnded(dto.code, {
        reason: 'frozen',
        by: seat.participantId,
      });
    this.logger.warn('chat_blocked', { chatId: dto.code });
    return { ok: true };
  }
}
