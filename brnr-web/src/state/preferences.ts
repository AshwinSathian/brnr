export type ThemeMode = "dark" | "light" | "system";

export type Preferences = {
  themeMode: ThemeMode;
  showReadReceipts: boolean;
  /** Discreet mode (O6, UX-17): messages blurred until pressed; the app blurs when hidden. */
  discreet: boolean;
};

const STORAGE_KEY = "brnr.web.prefs";

const DEFAULTS: Preferences = {
  themeMode: "system",
  showReadReceipts: true,
  discreet: false,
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
};
