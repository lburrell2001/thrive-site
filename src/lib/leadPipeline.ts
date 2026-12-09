// The pipeline board's data: cards, this week's numbers, and results by source.

import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import { zonedToUtc, localDate } from './bookingTime';
import { loadDealBoard } from './crmRepo';
import { fitTotal, type Fit } from './fitScore';
import { leadFacts } from './leadFacts';
import { QUIET_AFTER, crmStageFor, leadSource, leadStageOf, type LeadStage, type Magnet } from './leadStages';
import type { CrmDeal, CrmDealCard } from '@/types/crm';

const TZ = 'America/Chicago';
const DAY = 86_400_000;
const SOURCE_DAYS = 60;

export interface LeadCard extends CrmDealCard {
  column: LeadStage;
  magnet: Magnet | null;
  lead_source: string;
  score: number | null;
  /** Days since Lauren last reached them; since they arrived when she hasn't. */
  days: number;
  contacted: boolean;
  quiet: boolean;
}
export interface WeekNumbers { leads: number; fit: number; applications: number; calls: number; signed: number }
export interface Pipeline {
  /** Migration 087 is in. */
  ready: boolean;
  cards: LeadCard[];
  thisWeek: WeekNumbers;
  lastWeek: WeekNumbers;
  weekOf: string;
  sources: { source: string; leads: number; fit: number; signed: number }[];
}

/** Monday 00:00 in Dallas, `weeks` from this week, as an instant. */
export function weekStart(now: number, weeks = 0): { at: number; date: string } {
  const [y, m, d] = localDate(now, TZ).split('-').map(Number);
  const back = (new Date(Date.UTC(y, m - 1, d)).getUTCDay() + 6) % 7;
  const date = new Date(Date.UTC(y, m - 1, d - back + weeks * 7)).toISOString().slice(0, 10);
  return { at: zonedToUtc(date, '00:00', TZ), date };
}

export async function loadPipeline(db: SupabaseClient, now = Date.now()): Promise<Pipeline> {
  const [board, facts, contacts, applications] = await Promise.all([
    loadDealBoard(db),
    leadFacts(db),
    db.from('crm_contacts').select('*'),
    db.from('contact_inquiries').select('created_at').eq('project_type', 'Application').gte('created_at', new Date(weekStart(now, -1).at).toISOString()),
  ]);
  if (contacts.error) throw new Error(contacts.error.message);
  const people = new Map((contacts.data as { id: string; source: string; fit?: Fit | null }[]).map((c) => [c.id, c]));

  const cards = board.map((d): LeadCard => {
    const c = people.get(d.contact_id), f = facts.get(d.contact_id);
    const column = leadStageOf(d);
    const days = Math.max(0, Math.floor((now - Date.parse(f?.last_contact_at ?? d.created_at)) / DAY));
    return {
      ...d, column, days,
      magnet: f?.magnet ?? null,
      lead_source: leadSource({ deal: d.source, contact: c?.source ?? '', heard: f?.heard, site: f?.site }),
      score: c?.fit ? fitTotal(c.fit) : null,
      contacted: !!f?.last_contact_at,
      quiet: (column === 'call' || column === 'proposal') && days > QUIET_AFTER,
    };
  });

  const moved = (d: LeadCard, to: LeadStage, from: number, until: number) =>
    (d.lead_stage_log ?? []).some((x) => x.to === to && Date.parse(x.at) >= from && Date.parse(x.at) < until);
  // A lead is a person, however many deals; new work from a client's portal isn't one.
  const leadsIn = (from: number, until: number) => {
    const seen = new Map<string, LeadCard>();
    for (const d of cards) {
      const at = Date.parse(d.created_at);
      if (d.source !== 'portal' && at >= from && at < until) seen.set(d.contact_id, d);
    }
    return [...seen.values()];
  };
  const isFit = (d: LeadCard) => (d.score ?? 0) >= 7;
  const week = (from: number, until: number): WeekNumbers => {
    const leads = leadsIn(from, until);
    return {
      leads: leads.length,
      fit: leads.filter(isFit).length,
      applications: (applications.data ?? []).filter((a) => Date.parse(a.created_at) >= from && Date.parse(a.created_at) < until).length,
      calls: cards.filter((d) => moved(d, 'call', from, until)).length,
      signed: cards.filter((d) => d.column === 'signed' && moved(d, 'signed', from, until)).length,
    };
  };
  const monday = weekStart(now), last = weekStart(now, -1), next = weekStart(now, 1);

  const since = now - SOURCE_DAYS * DAY, end = now + DAY;
  const bySource = new Map<string, Pipeline['sources'][number]>();
  const row = (source: string) => {
    const key = source.toLowerCase();
    if (!bySource.has(key)) bySource.set(key, { source, leads: 0, fit: 0, signed: 0 });
    return bySource.get(key)!;
  };
  for (const d of leadsIn(since, end)) { const r = row(d.lead_source); r.leads += 1; if (isFit(d)) r.fit += 1; }
  for (const d of cards) if (d.column === 'signed' && moved(d, 'signed', since, end)) row(d.lead_source).signed += 1;

  return {
    ready: board.length ? board[0].lead_stage !== undefined : !(await db.from('crm_deals').select('lead_stage').limit(1)).error,
    cards,
    thisWeek: week(monday.at, next.at),
    lastWeek: week(last.at, monday.at),
    weekOf: monday.date,
    sources: [...bySource.values()].sort((a, b) => b.leads - a.leads || b.signed - a.signed),
  };
}

/** Put a deal in a column, moving its stage to match. */
export async function moveLead(db: SupabaseClient, dealId: string, to: LeadStage): Promise<void> {
  const { data, error } = await db.from('crm_deals').select('*').eq('id', dealId).maybeSingle();
  if (error) throw new Error(error.message);
  const deal = data as CrmDeal | null;
  if (!deal) throw new Error('That lead is gone');
  if (deal.lead_stage === undefined) throw new Error('Run migration 087 in Supabase first');
  const stage = crmStageFor(to, deal.stage);
  const { error: failed } = await db.from('crm_deals').update({
    lead_stage: to,
    ...(stage !== deal.stage ? { stage } : {}),
    // Finished work moved off Signed is back in play.
    ...(deal.closed_at && stage !== deal.stage ? { closed_at: null, closed_reason: null } : {}),
  }).eq('id', dealId);
  if (failed) throw new Error(failed.message);
}

const FROM = { applied: ['new', 'checked', 'nurture'], call: ['new', 'checked', 'applied', 'nurture'] } as const;

/** They applied or booked a call: the card moves forward, never back. Never throws. */
export async function advanceLead(db: SupabaseClient, dealId: string | null | undefined, to: keyof typeof FROM): Promise<void> {
  if (!dealId) return;
  try {
    const { data } = await db.from('crm_deals').select('lead_stage').eq('id', dealId).maybeSingle();
    if (data && (FROM[to] as readonly string[]).includes(data.lead_stage)) await moveLead(db, dealId, to);
  } catch (e) {
    console.error('[pipeline]', e);
  }
}
