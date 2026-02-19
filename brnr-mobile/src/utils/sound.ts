import { Audio, type AVPlaybackStatus, type AVPlaybackSource } from "expo-av";
import joinChimeAsset from "../../assets/sfx/join-chime.wav";
import sendTickAsset from "../../assets/sfx/send-tick.wav";
import wipeTickAsset from "../../assets/sfx/wipe-tick.wav";

type SoundPreferences = {
  soundsEnabled: boolean;
};

type SoundName = "send" | "join" | "wipe";

const soundPreferences: SoundPreferences = {
  soundsEnabled: false,
};

const sources: Record<SoundName, AVPlaybackSource> = {
  send: sendTickAsset,
  join: joinChimeAsset,
  wipe: wipeTickAsset,
};

const cache = new Map<SoundName, Audio.Sound>();
let audioModeReady = false;
let audioUnavailable = false;
let audioModeInitPromise: Promise<boolean> | null = null;

async function ensureAudioMode(): Promise<boolean> {
  if (audioUnavailable) return false;
  if (audioModeReady) return true;
  if (audioModeInitPromise) return audioModeInitPromise;

  audioModeInitPromise = Audio.setAudioModeAsync({
    allowsRecordingIOS: false,
    playsInSilentModeIOS: false,
    staysActiveInBackground: false,
    shouldDuckAndroid: true,
    playThroughEarpieceAndroid: false,
  })
    .then(() => {
      audioModeReady = true;
      return true;
    })
    .catch(() => {
      audioUnavailable = true;
      return false;
    })
    .finally(() => {
      audioModeInitPromise = null;
    });

  return audioModeInitPromise;
}

async function ensureLoaded(name: SoundName): Promise<Audio.Sound | null> {
  const existing = cache.get(name);
  if (existing) return existing;

  const snd = new Audio.Sound();
  try {
    const status = (await snd.loadAsync(sources[name])) as AVPlaybackStatus;
    if (!status.isLoaded) {
      await snd.unloadAsync().catch(() => {
        // ignore
      });
      return null;
    }
    cache.set(name, snd);
    return snd;
  } catch {
    await snd.unloadAsync().catch(() => {
      // ignore
    });
    return null;
  }
}

async function play(name: SoundName): Promise<void> {
  if (!soundPreferences.soundsEnabled || audioUnavailable) return;
  const ready = await ensureAudioMode();
  if (!ready) return;

  const snd = await ensureLoaded(name);
  if (!snd) return;

  try {
    await snd.replayAsync();
  } catch {
    // Keep app stable even if playback fails on device/simulator.
  }
}

async function cleanup(): Promise<void> {
  const values = [...cache.values()];
  cache.clear();
  await Promise.all(
    values.map((snd) =>
      snd.unloadAsync().catch(() => {
        // ignore
      }),
    ),
  );
}

export function setSoundPrefs(next: Partial<SoundPreferences>): void {
  if (typeof next.soundsEnabled === "boolean") {
    soundPreferences.soundsEnabled = next.soundsEnabled;
  }
}

export const sound = {
  preload(): void {
    if (!soundPreferences.soundsEnabled || audioUnavailable) return;
    void (async () => {
      const ready = await ensureAudioMode();
      if (!ready) return;
      await Promise.all([ensureLoaded("send"), ensureLoaded("join"), ensureLoaded("wipe")]);
    })();
  },
  playSendTick(): void {
    void play("send");
  },
  playJoinChime(): void {
    void play("join");
  },
  playWipeTick(): void {
    void play("wipe");
  },
  cleanup(): void {
    void cleanup();
  },
} as const;
