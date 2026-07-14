/* eslint-disable @typescript-eslint/no-unsafe-argument */
import { BlockService } from './block.service';

class FakeLogger {
  warn = jest.fn();
  log = jest.fn();
  error = jest.fn();
  debug = jest.fn();
}

function buildService(rosterEntry: { userId: string } | null) {
  const store = {
    freezeChat: jest.fn().mockResolvedValue(undefined),
  };
  const roster = {
    getByParticipantId: jest.fn().mockResolvedValue(rosterEntry),
  };
  const gateway = {
    disconnectRoomExcept: jest.fn().mockResolvedValue(undefined),
  };

  const service = new BlockService(
    store as any,
    roster as any,
    gateway as any,
    new FakeLogger() as any,
  );

  return { service, store, roster, gateway };
}

describe('BlockService', () => {
  it('freezes the chat and force-disconnects everyone but the blocker when caller is a participant', async () => {
    const { service, store, gateway } = buildService({ userId: 'user-1' });

    const res = await service.block(
      'a1b2c3d4e5f6',
      'user-1',
      'pAbCdEfGhIjKlMn1',
    );

    expect(res).toEqual({ ok: true });
    expect(store.freezeChat).toHaveBeenCalledWith('a1b2c3d4e5f6');
    expect(gateway.disconnectRoomExcept).toHaveBeenCalledWith(
      'a1b2c3d4e5f6',
      'pAbCdEfGhIjKlMn1',
    );
  });

  it('refuses to freeze a chat the caller is not a participant of', async () => {
    const { service, store, gateway } = buildService(null);

    await expect(
      service.block('a1b2c3d4e5f6', 'user-1', 'pAbCdEfGhIjKlMn1'),
    ).rejects.toThrow();

    expect(store.freezeChat).not.toHaveBeenCalled();
    expect(gateway.disconnectRoomExcept).not.toHaveBeenCalled();
  });

  it('refuses to freeze when participantId belongs to a different account', async () => {
    const { service, store } = buildService({ userId: 'someone-else' });

    await expect(
      service.block('a1b2c3d4e5f6', 'user-1', 'pAbCdEfGhIjKlMn1'),
    ).rejects.toThrow();

    expect(store.freezeChat).not.toHaveBeenCalled();
  });
});
