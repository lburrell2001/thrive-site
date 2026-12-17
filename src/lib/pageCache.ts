// Browser: the last data a page loaded, kept on this device so it shows at once
// next time (an installed app reopening) while the fresh copy loads. Entries
// older than `maxAge` are ignored: OneDrive's thumbnail links stop working
// after about an hour. Key it by who's signed in.

export function readCache<T>(key: string, maxAge = 45 * 60_000): T | null {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    const { at, data } = JSON.parse(raw) as { at: number; data: T };
    return Date.now() - at < maxAge ? data : null;
  } catch { return null; }
}

export function writeCache(key: string, data: unknown) {
  try { localStorage.setItem(key, JSON.stringify({ at: Date.now(), data })); }
  catch { /* full or private mode: just don't keep it */ }
}
