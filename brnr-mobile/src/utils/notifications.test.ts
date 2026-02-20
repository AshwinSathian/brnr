const mockSecureStore = new Map<string, string>();

type NotificationReceivedHandler = (evt: {
  request: { content: { data: unknown } };
}) => void;
type NotificationResponseHandler = (evt: {
  notification: { request: { content: { data: unknown } } };
}) => void;

const receivedHandlers: NotificationReceivedHandler[] = [];
const responseHandlers: NotificationResponseHandler[] = [];

jest.mock("expo-constants", () => ({
  __esModule: true,
  default: {
    appOwnership: "standalone",
  },
}));

jest.mock("react-native", () => ({
  Platform: { OS: "ios" },
}));

jest.mock("expo-secure-store", () => ({
  getItemAsync: jest.fn(async (key: string) => mockSecureStore.get(key) ?? null),
  setItemAsync: jest.fn(async (key: string, value: string) => {
    mockSecureStore.set(key, value);
  }),
  deleteItemAsync: jest.fn(async (key: string) => {
    mockSecureStore.delete(key);
  }),
}));

jest.mock("expo-notifications", () => ({
  addNotificationReceivedListener: jest.fn((handler: NotificationReceivedHandler) => {
    receivedHandlers.push(handler);
    return { remove: jest.fn() };
  }),
  addNotificationResponseReceivedListener: jest.fn((handler: NotificationResponseHandler) => {
    responseHandlers.push(handler);
    return { remove: jest.fn() };
  }),
  getPermissionsAsync: jest.fn(async () => ({ status: "granted", granted: true })),
  requestPermissionsAsync: jest.fn(async () => ({ status: "granted", granted: true })),
  setNotificationChannelAsync: jest.fn(async () => {}),
  getDevicePushTokenAsync: jest.fn(async () => ({ data: "native-token" })),
  AndroidImportance: { DEFAULT: 3 },
}));

import { persistWakeToken, registerWakePushHandler } from "./notifications";

function flushMicrotasks(): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(() => resolve(), 0);
  });
}

describe("wake push handler", () => {
  let originalDevFlag: boolean | undefined;

  beforeEach(() => {
    mockSecureStore.clear();
    receivedHandlers.length = 0;
    responseHandlers.length = 0;
    const globalObj = global as { __DEV__?: boolean };
    originalDevFlag = globalObj.__DEV__;
    globalObj.__DEV__ = false;
  });

  afterEach(() => {
    const globalObj = global as { __DEV__?: boolean };
    if (typeof originalDevFlag === "undefined") {
      delete globalObj.__DEV__;
    } else {
      globalObj.__DEV__ = originalDevFlag;
    }
    jest.restoreAllMocks();
  });

  it("triggers wake when wake_v1 token matches stored token", async () => {
    await persistWakeToken("wake-token-1");
    const onWake = jest.fn();
    const cleanup = await registerWakePushHandler(onWake);

    receivedHandlers[0]?.({
      request: {
        content: {
          data: { type: "wake_v1", wakeToken: "wake-token-1" },
        },
      },
    });

    await flushMicrotasks();
    expect(onWake).toHaveBeenCalledTimes(1);
    cleanup();
  });

  it("ignores wake_v1 when token does not match", async () => {
    await persistWakeToken("wake-token-1");
    const onWake = jest.fn();
    const cleanup = await registerWakePushHandler(onWake);

    responseHandlers[0]?.({
      notification: {
        request: {
          content: {
            data: { type: "wake_v1", wakeToken: "different-token" },
          },
        },
      },
    });

    await flushMicrotasks();
    expect(onWake).not.toHaveBeenCalled();
    cleanup();
  });

  it("rejects wake_v1 payloads with unexpected metadata keys in dev", async () => {
    (global as { __DEV__?: boolean }).__DEV__ = true;
    await persistWakeToken("wake-token-1");
    const onWake = jest.fn();
    const warnSpy = jest.spyOn(console, "warn").mockImplementation(() => {});
    const cleanup = await registerWakePushHandler(onWake);

    receivedHandlers[0]?.({
      request: {
        content: {
          data: {
            type: "wake_v1",
            wakeToken: "wake-token-1",
            chatId: "not-allowed",
          },
        },
      },
    });

    await flushMicrotasks();
    expect(onWake).not.toHaveBeenCalled();
    expect(warnSpy).toHaveBeenCalled();
    cleanup();
  });
});
