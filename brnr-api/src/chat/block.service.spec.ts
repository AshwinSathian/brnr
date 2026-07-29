/* eslint-disable @typescript-eslint/no-unsafe-argument */
import { BlockService } from './block.service';

class FakeLogger {
  warn = jest.fn();
  log = jest.fn();
  error = jest.fn();
  debug = jest.fn();
}

function buildService(opts: {
  rosterEntry: { userId: string; deviceId: string } | null;
  device: { revoked?: boolean } | null;
}) {
  const store = {
    freezeChat: jest.fn().mockResolvedValue(undefined),
  };
  const roster = {
    getByParticipantId: jest.fn().mockResolvedValue(opts.rosterEntry),
  };
  const gateway = {
    disconnectRoomExcept: jest.fn().mockResolvedValue(undefined),
  };
  const devices = {
    getByUserDevice: jest.fn().mockResolvedValue(opts.device),
  };

  const service = new BlockService(
    store as any,
    roster as any,
    gateway as any,
    new FakeLogger() as any,
    devices as any,
  );

  return { service, store, roster, gateway, devices };
}

const CALLER_DEVICE_ID = 'dddddddd-dddd-dddd-dddd-dddddddddddd';

describe('BlockService', () => {
  it('freezes the chat and force-disconnects everyone but the blocker when caller is a participant', async () => {
    const { service, store, gateway } = buildService({
      rosterEntry: { userId: 'user-1', deviceId: CALLER_DEVICE_ID },
      device: {},
    });

    const res = await service.block(
      'a1b2c3d4e5f6',
      'user-1',
      'pAbCdEfGhIjKlMn1',
      CALLER_DEVICE_ID,
    );

    expect(res).toEqual({ ok: true });
    expect(store.freezeChat).toHaveBeenCalledWith('a1b2c3d4e5f6');
    expect(gateway.disconnectRoomExcept).toHaveBeenCalledWith(
      'a1b2c3d4e5f6',
      'pAbCdEfGhIjKlMn1',
    );
  });

  it('refuses to freeze a chat the caller is not a participant of', async () => {
    const { service, store, gateway } = buildService({
      rosterEntry: null,
      device: {},
    });

    await expect(
      service.block(
        'a1b2c3d4e5f6',
        'user-1',
        'pAbCdEfGhIjKlMn1',
        CALLER_DEVICE_ID,
      ),
    ).rejects.toThrow();

    expect(store.freezeChat).not.toHaveBeenCalled();
    expect(gateway.disconnectRoomExcept).not.toHaveBeenCalled();
  });

  it('refuses to freeze when participantId belongs to a different device', async () => {
    const { service, store } = buildService({
      rosterEntry: { userId: 'user-1', deviceId: 'other-device-id' },
      device: {},
    });

    await expect(
      service.block(
        'a1b2c3d4e5f6',
        'user-1',
        'pAbCdEfGhIjKlMn1',
        CALLER_DEVICE_ID,
      ),
    ).rejects.toThrow();

    expect(store.freezeChat).not.toHaveBeenCalled();
  });

  it('allows a same-device block after userId churn (roster still has the stale userId, deviceId matches)', async () => {
    // Roster entry was written under a burner userId from a prior browser
    // session; the caller has since restarted the browser and re-authed
    // under a fresh userId, but kept the same durable deviceId.
    const { service, store, gateway } = buildService({
      rosterEntry: { userId: 'stale-user-id', deviceId: CALLER_DEVICE_ID },
      device: {},
    });

    const res = await service.block(
      'a1b2c3d4e5f6',
      'fresh-user-id',
      'pAbCdEfGhIjKlMn1',
      CALLER_DEVICE_ID,
    );

    expect(res).toEqual({ ok: true });
    expect(store.freezeChat).toHaveBeenCalledWith('a1b2c3d4e5f6');
    expect(gateway.disconnectRoomExcept).toHaveBeenCalledWith(
      'a1b2c3d4e5f6',
      'pAbCdEfGhIjKlMn1',
    );
  });

  it('refuses to freeze when the claimed deviceId is not registered to the caller', async () => {
    const { service, store, devices } = buildService({
      rosterEntry: { userId: 'user-1', deviceId: CALLER_DEVICE_ID },
      device: null,
    });

    await expect(
      service.block(
        'a1b2c3d4e5f6',
        'user-1',
        'pAbCdEfGhIjKlMn1',
        CALLER_DEVICE_ID,
      ),
    ).rejects.toThrow();

    expect(devices.getByUserDevice).toHaveBeenCalledWith(
      'user-1',
      CALLER_DEVICE_ID,
    );
    expect(store.freezeChat).not.toHaveBeenCalled();
  });

  it('refuses to freeze when the claimed deviceId is revoked', async () => {
    const { service, store } = buildService({
      rosterEntry: { userId: 'user-1', deviceId: CALLER_DEVICE_ID },
      device: { revoked: true },
    });

    await expect(
      service.block(
        'a1b2c3d4e5f6',
        'user-1',
        'pAbCdEfGhIjKlMn1',
        CALLER_DEVICE_ID,
      ),
    ).rejects.toThrow();

    expect(store.freezeChat).not.toHaveBeenCalled();
  });
});
