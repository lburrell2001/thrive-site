// "Partner – Social media management" (Dec 2026): social media for agency
// partners, priced from what's actually posted instead of a fixed package.
// Pure, so the builder, the API and the test script agree.
//
// Set the months, the posts each month (ramping up), the post mix, the
// platforms and the community management level; the rates (admin_config
// key `partner_rates`, edited on the Price List page) turn that into up to
// four lines: content planning, post creation, community management and
// cross-posting. Promo graphics are designed and charged in their own
// graphics lines, so here they only pay for writing + scheduling — never twice.

import { z } from 'zod';
import type { LineItem } from './lineItems';

export const partnerRatesSchema = z.object({
  /** Writing captions, sizing and scheduling: every post (promo and supplied). */
  post: z.number().min(0).max(10_000),
  /** A branded post or carousel Thrive designs: charged at this instead of `post`. */
  branded: z.number().min(0).max(10_000),
  /** Content planning + calendar, per month. */
  planning: z.number().min(0).max(10_000),
  /** Community management per month: a few times a week, or daily. */
  communityFew: z.number().min(0).max(10_000),
  communityDaily: z.number().min(0).max(10_000),
  /** Cross-posting to a second platform, per month. */
  crossPost: z.number().min(0).max(10_000),
});
export type PartnerRates = z.infer<typeof partnerRatesSchema>;

export const DEFAULT_PARTNER_RATES: PartnerRates = { post: 30, branded: 30, planning: 75, communityFew: 50, communityDaily: 100, crossPost: 100 };

export const RATE_LABELS: Record<keyof PartnerRates, string> = {
  post: 'Post creation + scheduling, per post',
  branded: 'Branded post/carousel, per post (instead of the above)',
  planning: 'Content planning + calendar, per month',
  communityFew: 'Community management, a few times a week, per month',
  communityDaily: 'Community management, daily, per month',
  crossPost: 'Cross-posting to a second platform, per month',
};

const month = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/);
export const socialConfigSchema = z.object({
  /** The option it's in (null = every option / no options). */
  tier: z.string().trim().max(80).nullable(),
  start: month,
  end: month,
  /** Posts in each month, start to end. */
  posts: z.array(z.number().int().min(0).max(500)).min(1).max(36),
  mix: z.object({ promo: z.number().int().min(0).max(5000), branded: z.number().int().min(0).max(5000), supplied: z.number().int().min(0).max(5000) }),
  platforms: z.enum(['facebook', 'instagram', 'both']),
  community: z.enum(['none', 'few', 'daily']),
  /** Descriptions Lauren rewrote, by line key; the rest are written from the settings. */
  edited: z.record(z.string(), z.string().max(2000)).default({}),
});
export type SocialConfig = z.infer<typeof socialConfigSchema>;
export const socialConfigsSchema = z.array(socialConfigSchema).max(10);

/** The months from start to end: ["2027-03", "2027-04", …]. */
export function monthsBetween(start: string, end: string): string[] {
  const out: string[] = [];
  let [y, m] = start.split('-').map(Number);
  const [ey, em] = end.split('-').map(Number);
  while ((y < ey || (y === ey && m <= em)) && out.length < 36) {
    out.push(`${y}-${String(m).padStart(2, '0')}`);
    m++; if (m > 12) { m = 1; y++; }
  }
  return out;
}

const monthName = (ym: string, opts: Intl.DateTimeFormatOptions = { month: 'long' }) =>
  new Date(`${ym}-15T12:00:00Z`).toLocaleDateString('en-US', { ...opts, timeZone: 'UTC' });

/** "March–June 2027", "November 2026 – February 2027", "March 2027". */
export function monthRange(start: string, end: string): string {
  if (start === end) return monthName(start, { month: 'long', year: 'numeric' });
  if (start.slice(0, 4) === end.slice(0, 4)) return `${monthName(start)}–${monthName(end)} ${end.slice(0, 4)}`;
  return `${monthName(start, { month: 'long', year: 'numeric' })} – ${monthName(end, { month: 'long', year: 'numeric' })}`;
}

export const totalPosts = (c: Pick<SocialConfig, 'posts'>) => c.posts.reduce((a, b) => a + b, 0);
export const mixTotal = (c: Pick<SocialConfig, 'mix'>) => c.mix.promo + c.mix.branded + c.mix.supplied;

/** Why the settings can't price yet, or null. A mix that doesn't add up is a warning, shown but allowed. */
export function socialProblem(c: SocialConfig): string | null {
  const months = monthsBetween(c.start, c.end);
  if (!months.length) return 'The end month is before the start month';
  if (c.posts.length !== months.length) return 'Set the posts for each month';
  return null;
}
export function mixWarning(c: SocialConfig): string | null {
  const t = totalPosts(c); const m = mixTotal(c);
  return m === t ? null : `The post mix adds up to ${m}, but there are ${t} posts`;
}

/**
 * The lines' names, short like a receipt with the count in brackets:
 * "Post creation (28 posts)". The comparison table reads the bracket as the
 * cell's note, so each option's line sits on the same row.
 */
export const SOCIAL_LINE_NAMES = {
  planning: 'Content planning',
  posts: 'Post creation',
  community: 'Community management',
  cross: 'Cross-posting to Instagram',
} as const;
export type SocialLineKey = keyof typeof SOCIAL_LINE_NAMES;
/** Is this one of the lines the social settings write? (Also the older "Social media: …" names.) */
export const isSocialLine = (name: string) =>
  Object.values(SOCIAL_LINE_NAMES).some((n) => name === n || name.startsWith(`${n} (`)) || /^social media: (content planning|post creation|community management|cross-posting)/i.test(name);

const money = (d: number) => `$${d.toLocaleString('en-US', { maximumFractionDigits: 2 })}`;
const PLATFORM: Record<SocialConfig['platforms'], string> = { facebook: 'Facebook', instagram: 'Instagram', both: 'Facebook and Instagram' };

/** The lines and what each would say if not rewritten. */
export function socialLines(c: SocialConfig, rates: PartnerRates): { key: SocialLineKey; line: LineItem; auto: string }[] {
  const months = monthsBetween(c.start, c.end);
  const n = months.length;
  const range = monthRange(c.start, c.end);
  const total = totalPosts(c);
  const perMonth = months.map((m, i) => `${monthName(m)} ${c.posts[i] ?? 0}`).join(', ');
  const where = c.platforms === 'both' ? 'Facebook (cross-posted to Instagram)' : PLATFORM[c.platforms];
  const out: { key: SocialLineKey; cents: number; auto: string }[] = [];

  out.push({ key: 'planning', cents: Math.round(n * rates.planning * 100),
    auto: `A monthly content calendar for ${range} (${n} month${n === 1 ? '' : 's'}), timed to the campaign and shared for approval before each month starts.` });

  const postCents = Math.round(((c.mix.promo + c.mix.supplied) * rates.post + c.mix.branded * rates.branded) * 100);
  out.push({ key: 'posts', cents: postCents,
    auto: `${total} posts on ${where}, ${range}: ${perMonth}. Mix: ${c.mix.promo} promo graphics (designed in the graphics line items; written and scheduled here), ${c.mix.branded} branded posts/carousels, ${c.mix.supplied} supplied photos/videos. Captions, hashtags, sizing and scheduling for every post.` });

  if (c.community !== 'none') {
    const rate = c.community === 'daily' ? rates.communityDaily : rates.communityFew;
    out.push({ key: 'community', cents: Math.round(n * rate * 100),
      auto: `Monitoring and replying to comments and messages ${c.community === 'daily' ? 'daily' : 'a few times a week'}, ${range}, and flagging questions to you.` });
  }
  if (c.platforms === 'both') {
    out.push({ key: 'cross', cents: Math.round(n * rates.crossPost * 100),
      auto: `Adapting and publishing every post to Instagram as well, ${range} (${n} month${n === 1 ? '' : 's'}).` });
  }
  return out.map((o) => ({
    key: o.key, auto: o.auto,
    line: {
      name: `${SOCIAL_LINE_NAMES[o.key]} (${o.key === 'posts' ? `${total} posts` : `${n} month${n === 1 ? '' : 's'}`})`,
      description: c.edited[o.key] ?? o.auto,
      hours: null, rate_cents: null, amount_cents: o.cents,
      category: 'Social media',
      ...(c.tier ? { tier: c.tier } : {}),
    },
  }));
}

/** Rate examples for the settings: what one month of each costs, as text. */
export const rateText = (r: PartnerRates) =>
  `${money(r.post)}/post · ${money(r.branded)}/branded post · ${money(r.planning)}/mo planning · ${money(r.communityFew)}–${money(r.communityDaily)}/mo community · ${money(r.crossPost)}/mo cross-posting`;
