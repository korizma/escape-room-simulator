interface SessionDetails {
  roomId: string;
  code: string;
  playerName: string;
  lastOpened: number;
}

export interface RecentSession extends SessionDetails {
  token: string;
}

export const RECENT_SESSION_PREFIX = "escape-room-sim:recent:";
const currentTab = new Map<string, SessionDetails>();

export function rememberSession(token: string, roomId: string, code: string, playerName: string) {
  const entry = { roomId, code, playerName, lastOpened: Date.now() };
  currentTab.set(token, entry);
  try {
    window.localStorage.setItem(RECENT_SESSION_PREFIX + token, JSON.stringify(entry));
  } catch {
    // Keep the current tab's resume entry when browser storage is unavailable.
  }
}

export function forgetSession(token: string) {
  currentTab.delete(token);
  try {
    window.localStorage.removeItem(RECENT_SESSION_PREFIX + token);
  } catch {
    // Browser storage can be unavailable even on the origin that issued the link.
  }
}

export function clearCachedRecentSession(key: string | null) {
  if (key === null) currentTab.clear();
  else if (key.startsWith(RECENT_SESSION_PREFIX)) currentTab.delete(key.slice(RECENT_SESSION_PREFIX.length));
}

export function recentSessions(): RecentSession[] {
  const entries = new Map(currentTab);
  try {
    const storage = window.localStorage;
    for (let index = 0; index < storage.length; index++) {
      const key = storage.key(index);
      if (!key?.startsWith(RECENT_SESSION_PREFIX)) continue;
      const token = key.slice(RECENT_SESSION_PREFIX.length);
      if (!/^[A-Za-z0-9_-]{32}$/.test(token)) continue;
      const entry = parseSession(storage.getItem(key));
      if (entry && entry.lastOpened >= (entries.get(token)?.lastOpened ?? 0)) entries.set(token, entry);
    }
  } catch {
    // The in-memory entries still work in this tab.
  }

  return Array.from(entries, ([token, details]) => ({ token, ...details }))
    .sort((left, right) => right.lastOpened - left.lastOpened);
}

function parseSession(raw: string | null): SessionDetails | undefined {
  if (!raw) return;
  try {
    const entry = JSON.parse(raw) as Partial<SessionDetails> | null;
    if (entry && typeof entry.roomId === "string" && typeof entry.code === "string" &&
        typeof entry.playerName === "string" && typeof entry.lastOpened === "number" && Number.isFinite(entry.lastOpened)) {
      return { roomId: entry.roomId, code: entry.code, playerName: entry.playerName, lastOpened: entry.lastOpened };
    }
  } catch {
    // Ignore an unreadable entry without affecting other players' saved links.
  }
}
