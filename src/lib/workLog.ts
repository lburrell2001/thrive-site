// Project work log (migration 089): pure helpers shared by admin, the portal
// and the update email. Time is stored in whole minutes.

export type WorkLogLink = { type: 'link'; url: string; label: string };
export type WorkLogFile = { type: 'file'; path: string; name: string; size: number; mime: string; url?: string | null };
export type WorkLogAttachment = WorkLogLink | WorkLogFile;

export type WorkLogEntry = {
  id: string; project_id: string; task_id: string | null; worked_on: string;
  minutes: number; description: string; shared: boolean; sent_at: string | null; created_at: string;
  /** Migration 092: pictures, files and links; where the entry moved the progress bar. */
  attachments?: WorkLogAttachment[]; progress?: number | null;
};

/** What can be attached: pictures and PDFs, up to 15 MB. */
export const LOG_FILE_TYPES: Record<string, string> = {
  'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/gif': 'gif', 'application/pdf': 'pdf',
};
export const LOG_FILE_MAX = 15 * 1024 * 1024;
export const isImage = (a: WorkLogAttachment) => a.type === 'file' && a.mime.startsWith('image/');

/** "https://example.com/a" → "example.com"; adds https:// when it's missing. Null when it isn't a web address. */
export function cleanUrl(text: string): string | null {
  const t = text.trim();
  if (!t) return null;
  try {
    const u = new URL(/^[a-z][a-z0-9+.-]*:/i.test(t) ? t : `https://${t}`);
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
    if (!u.hostname.includes('.')) return null;
    return u.toString();
  } catch {
    return null;
  }
}
export const linkLabel = (l: WorkLogLink) => l.label || new URL(l.url).hostname.replace(/^www\./, '');

/** "1.5", "1,5", "1:30", "90m", "1h 30m", "2 hrs", "45 min" → minutes; null when it can't be read. */
export function parseHours(text: string): number | null {
  const t = text.trim().toLowerCase().replace(',', '.');
  if (!t) return null;
  let m: RegExpMatchArray | null;
  if ((m = t.match(/^(\d+):([0-5]\d)$/))) return check(Number(m[1]) * 60 + Number(m[2]));
  if ((m = t.match(/^(\d+(?:\.\d+)?)\s*(?:h|hr|hrs|hour|hours)?$/))) return check(Math.round(Number(m[1]) * 60));
  if ((m = t.match(/^(\d+)\s*(?:m|min|mins|minutes?)$/))) return check(Number(m[1]));
  if ((m = t.match(/^(\d+(?:\.\d+)?)\s*(?:h|hr|hrs|hours?)\s*(\d+)\s*(?:m|min|mins|minutes?)?$/))) return check(Math.round(Number(m[1]) * 60) + Number(m[2]));
  return null;
}

function check(n: number): number | null {
  return Number.isFinite(n) && n > 0 && n <= 1440 ? n : null;
}

/** 90 → "1.5 hrs", 60 → "1 hr", 45 → "45 min", 100 → "1 hr 40 min". */
export function hoursText(minutes: number): string {
  if (minutes < 60) return `${minutes} min`;
  const h = minutes / 60;
  if (minutes % 15 === 0) {
    const n = Number.isInteger(h) ? String(h) : String(Number(h.toFixed(2)));
    return `${n} ${h === 1 ? 'hr' : 'hrs'}`;
  }
  const whole = Math.floor(h);
  return `${whole} ${whole === 1 ? 'hr' : 'hrs'} ${minutes % 60} min`;
}

/** The minutes as the edit box shows them: 90 → "1.5", 100 → "1:40". */
export function hoursInput(minutes: number): string {
  return minutes % 15 === 0 ? String(minutes / 60) : `${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, '0')}`;
}

export const totalMinutes = (entries: Pick<WorkLogEntry, 'minutes'>[]) => entries.reduce((s, e) => s + e.minutes, 0);

/** Entries grouped by day, newest day first; each day's entries oldest first. */
export function byDay<T extends Pick<WorkLogEntry, 'worked_on' | 'minutes' | 'created_at'>>(entries: T[]): { day: string; minutes: number; entries: T[] }[] {
  const days = new Map<string, T[]>();
  for (const e of entries) days.set(e.worked_on, [...(days.get(e.worked_on) ?? []), e]);
  return [...days.entries()]
    .sort(([a], [b]) => (a < b ? 1 : a > b ? -1 : 0))
    .map(([day, list]) => {
      const sorted = [...list].sort((a, b) => (a.created_at < b.created_at ? -1 : 1));
      return { day, minutes: totalMinutes(sorted), entries: sorted };
    });
}

/** "2026-12-16" → "Wednesday, Dec 16" (adds the year when it isn't this year). */
export function dayLabel(day: string, now = new Date()): string {
  const d = new Date(`${day}T12:00:00`);
  const sameYear = d.getFullYear() === now.getFullYear();
  return d.toLocaleDateString('en-US', { weekday: 'long', month: 'short', day: 'numeric', ...(sameYear ? {} : { year: 'numeric' }) });
}

/** Today in Dallas, as YYYY-MM-DD. */
export const dallasToday = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Chicago' }).format(new Date());
