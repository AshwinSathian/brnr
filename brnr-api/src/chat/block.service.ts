import type { BlockChatResponseDto } from '@brnr/contracts';
import { ForbiddenException, Injectable } from '@nestjs/common';
import { AppLogger } from '../common/logger/logger.service';
import { DeviceRepo } from '../devices/repos/device.repo';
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
    private readonly devices: DeviceRepo,
  ) {}

  /**
   * Freezes a chat's rendezvous so it can never be rejoined, then
   * force-disconnects every other live socket in the room. BRNR has no
   * persistent identity to block a *person* — only a chat code to freeze.
   * See docs/relaunch/02-trust-safety-compliance.md §3.2.
   *
   * Authorization is keyed on deviceId, not userId: userId is a
   * session-scoped burner identity that churns on every browser restart,
   * while deviceId is the durable identity a same-device caller keeps across
   * sessions. The claimed deviceId is verified against DeviceRepo for the
   * caller's *current* userId before being trusted — ensureAuth() on every
   * client always re-registers the persisted deviceId under whatever userId
   * is currently active, so a valid, non-revoked record here proves this
   * deviceId belongs to this caller's current authenticated session.
   */
  async block(
    chatId: string,
    callerUserId: string,
    participantId: string,
    deviceId: string,
  ): Promise<BlockChatResponseDto> {
    const device = await this.devices.getByUserDevice(callerUserId, deviceId);
    if (!device || device.revoked) {
      throw new ForbiddenException('Not a participant of this chat');
    }

    const entry = await this.roster.getByParticipantId(chatId, participantId);
    if (!entry || entry.deviceId !== deviceId) {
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
