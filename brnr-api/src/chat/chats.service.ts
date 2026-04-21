import {
  type BrnrChatAvailabilityResponseDto,
  type ChatRoomStatus,
} from '@brnr/contracts';
import { Injectable } from '@nestjs/common';
import { ChatRosterRepo } from '../presence/chat-roster.repo';

@Injectable()
export class ChatsService {
  constructor(private readonly roster: ChatRosterRepo) {}

  getAvailability(chatId: string): BrnrChatAvailabilityResponseDto {
    const distinctUserIds = new Set(
      this.roster.list(chatId).map((e) => e.userId),
    );
    const count = Math.min(distinctUserIds.size, 2) as 0 | 1 | 2;
    const status: ChatRoomStatus =
      count === 0 ? 'open' : count === 1 ? 'waiting' : 'full';
    return { participantCount: count, status };
  }
}
