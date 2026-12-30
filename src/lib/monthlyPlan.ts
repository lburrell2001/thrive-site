// Monthly plans (migration 105): moving a client from a website project to a
// care plan or retainer. Pure: the wording, dates, prices and what counts as a
// website, shared by admin, the client's page and the server (monthlyPlans.ts).

import { usd, longDay } from './autopay';
import { isRetainer } from './carePlans';
import { addMonths } from './retainer';

export type PlanStatus = 'offered' | 'approved' | 'active' | 'declined' | 'cancelled' | 'ended';
export type PlanKind = 'care' | 'retainer';

/** A plan as admin sees it. `state` is where it really stands: an active one whose deal or schedule was stopped elsewhere is ended. */
export type MonthlyPlanView = {
  id: string; contact_id: string; client_name: string; status: PlanStatus; state: 'offered' | 'approved' | 'active' | 'paused' | 'declined' | 'cancelled' | 'ended';
  kind: PlanKind; name: string; monthly_cents: number; hours_per_month: number | null; starts_on: string; minimum_months: number | null;
  sent_to: string | null; sent_at: string | null; viewed_at: string | null; pay_by: 'card' | 'invoice' | null; decline_reason: string | null;
  source_project_id: string | null; project_id: string | null; deal_id: string | null; subscription_id: string | null;
  next_invoice_on: string | null; link: string;
};

/** A plan from the price list, ready to pick. */
export type PlanChoice = { id: string; name: string; kind: PlanKind; type: 'code' | 'hosted' | null; price_cents: number; description: string; hours: number | null };

export type PlanOptions = {
  ready: boolean;
  contact: { id: string; name: string; email: string | null; nonprofit: boolean };
  plans: PlanChoice[];
  nonprofit_percent: number;
  website_type: 'code' | 'hosted';
  platform: string;
  /** Their website projects, the one being moved first. */
  projects: { id: string; name: string; done: boolean }[];
  /** A care plan or retainer they already accepted on an estimate. */
  agreed: { estimate_number: string; name: string; plan_id: string | null; monthly_cents: number; description: string } | null;
  /** One waiting on them, or running. */
  current: MonthlyPlanView | null;
  agreement_signed: boolean;
};

export const planKind = (name: string): PlanKind => (isRetainer(name) ? 'retainer' : 'care');
export const planProjectName = (kind: PlanKind) => (kind === 'retainer' ? 'Website retainer' : 'Website care');
/** The price list's name without "– Hosted" / "– Built from code", as the client reads it. */
export const planName = (name: string) => name.replace(/\s*[–—-]\s*(built from code|hosted)\s*$/i, '').trim();

/** "5 hours of new work each month" → 5. */
export function hoursIn(description: string): number | null {
  const m = description.match(/(\d+(?:\.\d+)?)\s*hours?\b/i);
  return m ? Number(m[1]) : null;
}

/** "Basic plus 1 hour of edits" says nothing on its own: spell out the plan it builds on. */
export function spellOut(description: string, siblings: { name: string; description: string }[], depth = 0): string {
  const m = description.match(/^(basic|standard)\s+plus\s+(.+)$/i);
  if (!m || depth > 2) return description;
  const base = siblings.find((x) => new RegExp(`^care plan\\s*[–—-]\\s*${m[1]}\\b`, 'i').test(x.name));
  return base ? `${spellOut(base.description, siblings, depth + 1)}, plus ${m[2]}` : description;
}

export const discounted = (cents: number, percent: number) => Math.round(cents * (1 - percent / 100));

/** What they agree to, word for word (kept with their yes). */
export function termsText(p: { name: string; monthly_cents: number; minimum_months: number | null }, start: string): string {
  return `Start ${p.name} for ${usd(p.monthly_cents)} a month, beginning ${longDay(start)}. ${p.minimum_months
    ? `It runs for at least ${p.minimum_months} month${p.minimum_months === 1 ? '' : 's'} (through ${longDay(lastDay(start, p.minimum_months))}), then month to month until I cancel with 14 days’ written notice.`
    : 'It’s month to month until I cancel with 14 days’ written notice.'}`;
}
const dayBefore = (ymd: string) => new Date(Date.parse(`${ymd}T12:00:00Z`) - 86_400_000).toISOString().slice(0, 10);
export const lastDay = (start: string, months: number) => dayBefore(addMonths(start, months));

export const dallasToday = (at = new Date()) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Chicago' }).format(at);
export const tomorrow = (today = dallasToday()) => new Date(Date.parse(`${today}T12:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
export const firstOfNextMonth = (today = dallasToday()) => addMonths(`${today.slice(0, 7)}-01`, 1);
/** The first invoice is made the morning it's due, so the earliest start is tomorrow. */
export const startFrom = (startsOn: string, today = dallasToday()) => (startsOn > today ? startsOn : tomorrow(today));

/** The plan month a day falls in: from the start day to the day before it next month. */
export function planMonth(startsOn: string, today = dallasToday()): { from: string; to: string } {
  let n = 0;
  while (n < 1200 && addMonths(startsOn, n + 1) <= today) n++;
  return { from: addMonths(startsOn, n), to: dayBefore(addMonths(startsOn, n + 1)) };
}

export const hoursOf = (n: number) => `${Number(n.toFixed(2))} hour${n === 1 ? '' : 's'}`;

// ── Websites ─────────────────────────────────────────────────────────────────

type Line = { name?: string; description?: string; category?: string };
const WEBSITE = /\bweb ?site|\bweb (design|dev|page)|\blanding page|\bshopify\b|\bsquarespace\b|\bwix\b|online store|e-?commerce/i;

/** Whether a project is a website: by its name, its deal's or what was billed on it. */
export const isWebsite = (names: (string | null | undefined)[], lines: Line[] = []) =>
  names.some((n) => WEBSITE.test(n ?? '')) || lines.some((l) => WEBSITE.test(`${l.category ?? ''} ${l.name ?? ''}`) && !/care plan|retainer/i.test(l.name ?? ''));

/** Built from code or hosted, and on which platform, read from what they bought. */
export function websiteSetup(lines: Line[]): { type: 'code' | 'hosted'; platform: string } {
  const hosted = lines.filter((l) => /\bhosted\b/i.test(`${l.category ?? ''} ${l.name ?? ''}`));
  const code = lines.some((l) => /built from code/i.test(`${l.category ?? ''} ${l.name ?? ''}`));
  if (!hosted.length || code) return { type: 'code', platform: '' };
  const found = new Set(hosted.flatMap((l) => (`${l.name ?? ''} ${l.description ?? ''}`.match(/\b(Wix|Squarespace|Shopify)\b/gi) ?? [])).map((x) => x[0].toUpperCase() + x.slice(1).toLowerCase()));
  return { type: 'hosted', platform: found.size === 1 ? [...found][0] : '' };
}
