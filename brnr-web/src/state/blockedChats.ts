const STORAGE_KEY = "brnr.web.blockedChats";
const MAX_ENTRIES = 200;

async function sha256Hex(input: string): Promise<string> {
  const bytes = new TextEncoder().encode(input);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

function load(): string[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((v): v is string => typeof v === "string");
  } catch {
    return [];
  }
}

function save(hashes: string[]): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(hashes));
  } catch { /* storage unavailable — private browsing / quota exceeded */ }
}

export async function isChatCodeBlocked(chatId: string): Promise<boolean> {
  const hash = await sha256Hex(chatId.toLowerCase());
  return load().includes(hash);
}

export async function blockChatCodeLocally(chatId: string): Promise<void> {
  const hash = await sha256Hex(chatId.toLowerCase());
  const current = load();
  if (current.includes(hash)) return;
  save([...current, hash].slice(-MAX_ENTRIES));
}
