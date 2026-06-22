export type ThemeMode = "dark" | "light" | "system";

export type Preferences = {
  themeMode: ThemeMode;
  soundEnabled: boolean;
  showReadReceipts: boolean;
  randomChatAvailable: boolean;
  onboardingCompleted: boolean;
};

const STORAGE_KEY = "brnr.web.prefs";

const DEFAULTS: Preferences = {
  themeMode: "dark",
  soundEnabled: true,
  showReadReceipts: true,
  randomChatAvailable: false,
  onboardingCompleted: false,
};

function load(): Preferences {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { ...DEFAULTS };
    const parsed = JSON.parse(raw) as Partial<Preferences>;
    return { ...DEFAULTS, ...parsed };
  } catch {
    return { ...DEFAULTS };
  }
}

function save(prefs: Preferences): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(prefs));
  } catch { /* storage unavailable */ }
}

type Listener = (prefs: Preferences) => void;
const listeners = new Set<Listener>();

let _current: Preferences = load();

export const preferencesStore = {
  get(): Preferences {
    return _current;
  },

  set<K extends keyof Preferences>(key: K, value: Preferences[K]): void {
    _current = { ..._current, [key]: value };
    save(_current);
    listeners.forEach((fn) => fn(_current));
  },

  subscribe(fn: Listener): () => void {
    listeners.add(fn);
    return () => listeners.delete(fn);
  },

  reset(): void {
    _current = { ...DEFAULTS };
    save(_current);
    listeners.forEach((fn) => fn(_current));
  },
};
