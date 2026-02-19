import joinChimeAsset from "../../assets/sfx/join-chime.wav";
import sendTickAsset from "../../assets/sfx/send-tick.wav";
import wipeTickAsset from "../../assets/sfx/wipe-tick.wav";

type SoundPreferences = {
  soundsEnabled: boolean;
};

type SoundName = "send" | "join" | "wipe";
type AudioModule = typeof import("expo-av");
type PlaybackStatusLike = Readonly<{ isLoaded?: boolean }>;
type LoadedSound = Readonly<{
  loadAsync: (source: unknown) => Promise<unknown>;
  unloadAsync: () => Promise<unknown>;
  replayAsync: () => Promise<unknown>;
}>;

const soundPreferences: SoundPreferences = {
  soundsEnabled: false,
};

const sources: Record<SoundName, number> = {
  send: sendTickAsset,
  join: joinChimeAsset,
  wipe: wipeTickAsset,
};

const cache = new Map<SoundName, LoadedSound>();
let audioModeReady = false;
let audioUnavailable = false;
let audioModeInitPromise: Promise<boolean> | null = null;
let audioModulePromise: Promise<AudioModule | null> | null = null;

async function loadAudioModule(): Promise<AudioModule | null> {
  if (audioUnavailable) return null;
  if (audioModulePromise) return audioModulePromise;

  audioModulePromise = import("expo-av")
    .then((mod) => mod)
    .catch(() => {
      audioUnavailable = true;
      return null;
    })
    .finally(() => {
      audioModulePromise = null;
    });

  return audioModulePromise;
}

async function ensureAudioMode(): Promise<boolean> {
  if (audioUnavailable) return false;
  if (audioModeReady) return true;
  if (audioModeInitPromise) return audioModeInitPromise;

  audioModeInitPromise = (async () => {
    const audio = await loadAudioModule();
    if (!audio) return false;
    try {
      await audio.Audio.setAudioModeAsync({
        allowsRecordingIOS: false,
        playsInSilentModeIOS: false,
        staysActiveInBackground: false,
        shouldDuckAndroid: true,
        playThroughEarpieceAndroid: false,
      });
      audioModeReady = true;
      return true;
    } catch {
      audioUnavailable = true;
      return false;
    } finally {
      audioModeInitPromise = null;
    }
  })();

  return audioModeInitPromise;
}

async function ensureLoaded(name: SoundName): Promise<LoadedSound | null> {
  const existing = cache.get(name);
  if (existing) return existing;

  const audio = await loadAudioModule();
  if (!audio) return null;

  const snd = new audio.Audio.Sound() as LoadedSound;
  try {
    const status = (await snd.loadAsync(sources[name])) as PlaybackStatusLike;
    if (!status?.isLoaded) {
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
