// Moving a client to monthly (migration 105): the offer, their yes, and the
// set-up it makes — a monthly deal, a "Website care" project where the work is
// logged, and the recurring invoice.
//
// Starting a plan is safe to run twice or again after a cut-off: the deal and
// the recurring invoice take the plan's own id, so a second one can't be made,
// and only the run that turns the plan from approved to active tells anyone.
// The deal is won by their first payment, like every deal (065).

import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import { timingSafeEqual } from 'node:crypto';
import { tellLauren } from './agencyNotify';
import { consentText, longDay, usd } from './autopay';
import { offerAutopay, startSetup, stopAutopay, stripeClient } from './autopayRepo';
import { RETAINER_CATEGORY, isCareOrRetainer } from './carePlans';
import { crmContact, deliver, notifyPortalClient } from './clientNotify';
import { closeDeal } from './dealClose';
import { NONPROFIT_LINE, isMonthly, selectLines, type LineItem, type LineSelection } from './lineItems';
import {
  hoursIn, isWebsite, planKind, planName, planProjectName, spellOut, startFrom, termsText, websiteSetup,
  type MonthlyPlanView, type PlanChoice, type PlanOptions, type PlanStatus,
} from './monthlyPlan';
import { addDealProject, makePortalClient } from './portalClient';
import { setProjectProgress } from './projectWork';
import { SITE_URL } from './seo';

type Result<T = object> = ({ ok: true } & T) | { ok: false; error: string; status?: number };
type Row = {
  id: string; contact_id: string; source_project_id: string | null; finish_source: boolean; status: PlanStatus; kind: 'care' | 'retainer';
  name: string; description: string; project_name: string; monthly_cents: number; regular_cents: number | null; discount_percent: number | null;
  hours_per_month: number | null; starts_on: string; minimum_months: number | null; note: string | null;
  access_token: string; sent_to: string | null; sent_at: string | null; viewed_at: string | null;
  approved_at: string | null; approved_by: string | null; approved_via: 'client' | 'admin' | null; terms_text: string | null; pay_by: 'card' | 'invoice' | null;
  decline_reason: string | null; client_id: string | null; deal_id: string | null; project_id: string | null; subscription_id: string | null; created_at: string;
};

export const NOT_READY = 'Run migration 105 in Supabase to move clients to monthly.';
const missing = (m?: string) => !!m && /monthly_plans/.test(m) && /does not exist|schema cache|could not find/i.test(m);
const DISMISS_KEY = 'monthly_offer_dismissed';
const now = () => new Date().toISOString();
const same = (a: string | null | undefined, b: string | null | undefined) => !!a && !!b && a.trim().toLowerCase() === b.trim().toLowerCase();
const planLink = (r: Pick<Row, 'id' | 'access_token'>) => `${SITE_URL}/plan/${r.id}?t=${r.access_token}`;
const fail = (error: string, status?: number) => ({ ok: false as const, error, ...(status ? { status } : {}) });
const price = (r: Pick<Row, 'monthly_cents'>) => `${usd(r.monthly_cents)} a month`;

async function note(db: SupabaseClient, r: Row, body: string, kind: 'note' | 'email' = 'note') {
  await db.from('crm_activities').insert({ contact_id: r.contact_id, kind, body, metadata: { monthly_plan_id: r.id }, ...(r.deal_id ? { deal_id: r.deal_id } : {}) });
}
async function whoIs(db: SupabaseClient, contactId: string): Promise<string> {
  const { data } = await db.from('crm_contacts').select('name, company, email').eq('id', contactId).maybeSingle();
  return data?.company || data?.name || data?.email || 'A client';
}

// ── Reading ──────────────────────────────────────────────────────────────────

/** Plans with where they really stand (an active one stopped from its deal, project or schedule is ended). Null before 105. */
async function views(db: SupabaseClient, rows: Row[]): Promise<MonthlyPlanView[]> {
  const ids = (f: (r: Row) => string | null) => [...new Set(rows.map(f).filter((x): x is string => !!x))];
  const [subs, deals, contacts] = await Promise.all([
    ids((r) => r.subscription_id).length ? db.from('portal_invoice_subscriptions').select('id, status, next_due_date, amount_cents').in('id', ids((r) => r.subscription_id)) : { data: [] },
    ids((r) => r.deal_id).length ? db.from('crm_deals').select('id, stage, closed_at').in('id', ids((r) => r.deal_id)) : { data: [] },
    rows.length ? db.from('crm_contacts').select('id, name, company, email').in('id', ids((r) => r.contact_id)) : { data: [] },
  ]);
  return rows.map((r) => {
    const sub = (subs.data ?? []).find((s) => s.id === r.subscription_id);
    const deal = (deals.data ?? []).find((x) => x.id === r.deal_id);
    const c = (contacts.data ?? []).find((x) => x.id === r.contact_id);
    const state = r.status !== 'active' ? r.status : !sub || sub.status === 'cancelled' || !deal || deal.closed_at || deal.stage === 'lost' ? 'ended' as const : sub.status === 'paused' ? 'paused' as const : 'active' as const;
    return {
      id: r.id, contact_id: r.contact_id, client_name: c?.company || c?.name || c?.email || 'Client', status: r.status, state, kind: r.kind, name: r.name,
      // The amount can be changed on the schedule later.
      monthly_cents: sub?.amount_cents ?? r.monthly_cents, hours_per_month: r.hours_per_month === null ? null : Number(r.hours_per_month),
      starts_on: r.starts_on, minimum_months: r.minimum_months, sent_to: r.sent_to, sent_at: r.sent_at, viewed_at: r.viewed_at, pay_by: r.pay_by, decline_reason: r.decline_reason,
      source_project_id: r.source_project_id, project_id: r.project_id, deal_id: r.deal_id, subscription_id: r.subscription_id,
      next_invoice_on: state === 'active' ? sub?.next_due_date ?? null : null, link: planLink(r),
    };
  });
}

/** The one that matters for a contact: waiting or running, else null. */
const currentOf = (all: MonthlyPlanView[]) => all.find((p) => ['active', 'paused'].includes(p.state)) ?? all.find((p) => ['offered', 'approved'].includes(p.state)) ?? null;

export async function planForContact(db: SupabaseClient, contactId: string): Promise<MonthlyPlanView | null> {
  const { data, error } = await db.from('monthly_plans').select('*').eq('contact_id', contactId).order('created_at', { ascending: false });
  return error ? null : currentOf(await views(db, (data ?? []) as Row[]));
}

/** The plan a monthly project belongs to. */
export async function planForProject(db: SupabaseClient, projectId: string): Promise<MonthlyPlanView | null> {
  const { data, error } = await db.from('monthly_plans').select('*').eq('project_id', projectId).order('created_at', { ascending: false }).limit(1);
  return error ? null : (await views(db, (data ?? []) as Row[]))[0] ?? null;
}

/** A client's running plans with hours, for My Projects in their portal. */
export async function planHoursFor(db: SupabaseClient, clientId: string): Promise<{ project_id: string; name: string; hours: number; starts_on: string }[]> {
  const { data, error } = await db.from('monthly_plans').select('*').eq('client_id', clientId).eq('status', 'active').not('hours_per_month', 'is', null);
  if (error) return [];
  return (await views(db, (data ?? []) as Row[])).filter((p) => p.state === 'active' && p.project_id && p.hours_per_month)
    .map((p) => ({ project_id: p.project_id!, name: p.name, hours: p.hours_per_month!, starts_on: p.starts_on }));
}

type Project = { id: string; name: string; client_id: string; crm_deal_id: string | null; kind: string | null; status: string; archived: boolean; completed_at: string | null; progress: number | null };
type Billed = { portal_client_id?: string | null; crm_contact_id?: string | null; client_id?: string; title?: string; project_name?: string | null; crm_deal_id: string | null; line_items: LineItem[] | null; selection?: LineSelection | null; status: string };
const PROJECT_COLS = 'id, name, client_id, crm_deal_id, kind, status, archived, completed_at, progress';

/** What was quoted or billed on a project (its deal, else its name). */
function linesFor(p: Project, estimates: Billed[], invoices: Billed[]): LineItem[] {
  const on = (x: Billed) => (p.crm_deal_id && x.crm_deal_id === p.crm_deal_id) || same(x.title ?? x.project_name, p.name);
  return [...estimates, ...invoices].filter((x) => x.status !== 'declined' && on(x)).flatMap((x) => selectLines(x.line_items ?? [], x.selection ?? null));
}

/** Everything the "Move to monthly" window needs. */
export async function planOptions(db: SupabaseClient, where: { contactId?: string; clientId?: string; projectId?: string }): Promise<Result<{ data: PlanOptions }>> {
  let q = db.from('crm_contacts').select('*');
  if (where.contactId) q = q.eq('id', where.contactId); else q = q.eq('portal_client_id', where.clientId ?? '');
  const { data: c } = await q.maybeSingle();
  if (!c) return fail('That client isn’t in People yet.', 404);
  const portal = c.portal_client_id as string | null;
  const mine = portal ? `crm_contact_id.eq.${c.id},portal_client_id.eq.${portal}` : `crm_contact_id.eq.${c.id}`;
  const [plans, cats, items, np, projects, estimates, invoices, contracts] = await Promise.all([
    db.from('monthly_plans').select('*').eq('contact_id', c.id).order('created_at', { ascending: false }),
    db.from('price_categories').select('id, name, website_type'),
    db.from('price_items').select('id, category_id, name, description, price, price_type, is_active, sort_order').eq('price_type', 'monthly').eq('is_active', true).order('sort_order'),
    db.from('admin_config').select('value').eq('key', 'nonprofit_percent').maybeSingle(),
    portal ? db.from('portal_projects').select(PROJECT_COLS).eq('client_id', portal).order('created_at', { ascending: false }) : { data: [] },
    db.from('estimates').select('estimate_number, title, crm_deal_id, line_items, selection, status, accepted_at').or(mine).order('created_at', { ascending: false }),
    portal ? db.from('portal_invoices').select('project_name, crm_deal_id, line_items, status').eq('client_id', portal) : { data: [] },
    db.from('contracts').select('id').or(mine).eq('kind', 'client').eq('status', 'signed').limit(1),
  ]);
  const had = plans.error ? [] : await views(db, (plans.data ?? []) as Row[]);

  const cat = new Map((cats.data ?? []).map((x) => [x.id as string, x as { name: string; website_type: 'code' | 'hosted' | null }]));
  const listed = (items.data ?? []).filter((i) => isCareOrRetainer(i.name) && Number(i.price) > 0);
  const choices: PlanChoice[] = listed.map((i) => {
    const type = cat.get(i.category_id)?.name === RETAINER_CATEGORY ? null : cat.get(i.category_id)?.website_type ?? null;
    const siblings = listed.filter((x) => x.category_id === i.category_id);
    return { id: i.id, name: i.name, kind: planKind(i.name), type, price_cents: Math.round(Number(i.price) * 100), description: spellOut(i.description, siblings), hours: hoursIn(i.description) };
  });

  const ests = (estimates.data ?? []) as unknown as (Billed & { estimate_number: string; accepted_at: string | null })[];
  const invs = (invoices.data ?? []) as unknown as Billed[];
  const all = ((projects.data ?? []) as Project[]).filter((p) => p.kind !== 'care' && p.kind !== 'social' && p.status !== 'lost');
  const sites = all.filter((p) => p.id === where.projectId || isWebsite([p.name], linesFor(p, ests, invs)));
  sites.sort((a, b) => Number(b.id === where.projectId) - Number(a.id === where.projectId) || (b.completed_at ?? '').localeCompare(a.completed_at ?? ''));
  const setup = websiteSetup(sites[0] ? linesFor(sites[0], ests, invs) : ests.flatMap((e) => e.line_items ?? []));

  // A care plan or retainer on an estimate they accepted, unless a plan has been started since.
  let agreed: PlanOptions['agreed'] = null;
  if (!had.some((p) => ['active', 'paused', 'ended'].includes(p.state))) {
    for (const e of ests) {
      if (!e.accepted_at || e.status === 'declined') continue;
      const lines = selectLines(e.line_items ?? [], e.selection ?? null);
      const line = lines.find((l) => isMonthly(l) && isCareOrRetainer(l.name) && l.amount_cents > 0);
      if (!line) continue;
      const off = lines.filter((l) => isMonthly(l) && NONPROFIT_LINE.test(l.name)).reduce((n, l) => n + l.amount_cents, 0);
      agreed = { estimate_number: e.estimate_number, name: line.name, plan_id: choices.find((x) => same(x.name, line.name))?.id ?? null, monthly_cents: Math.max(0, line.amount_cents + off), description: line.description.replace(/\s*\/\s*mo(nth)?\.?\s*$/i, '').replace(/^~/, '').trim() };
      break;
    }
  }
  const pct = Number(np.data?.value);
  return { ok: true, data: {
    ready: !plans.error, contact: { id: c.id, name: c.company || c.name || c.email || 'them', email: c.email, nonprofit: !!c.is_nonprofit },
    plans: choices, nonprofit_percent: pct > 0 && pct <= 100 ? pct : 15, website_type: setup.type, platform: setup.platform,
    projects: sites.map((p) => ({ id: p.id, name: p.name, done: !!p.completed_at || p.archived })),
    agreed, current: currentOf(had), agreement_signed: !!contracts.data?.length,
  } };
}

// ── Home ─────────────────────────────────────────────────────────────────────

export type MonthlyHome = {
  /** Launched websites with no monthly plan. */
  offer: { project_id: string; project_name: string; client_id: string; contact_id: string; client_name: string; completed_at: string }[];
  /** Offers waiting on them, and yeses whose set-up was cut off. */
  waiting: MonthlyPlanView[];
};

async function dismissed(db: SupabaseClient): Promise<Record<string, string>> {
  const { data } = await db.from('admin_config').select('value').eq('key', DISMISS_KEY).maybeSingle();
  try { return data?.value ? JSON.parse(String(data.value)) as Record<string, string> : {}; } catch { return {}; }
}
export async function dismissOffer(db: SupabaseClient, projectId: string): Promise<Result> {
  const all = await dismissed(db);
  all[projectId] = now();
  const { error } = await db.from('admin_config').upsert({ key: DISMISS_KEY, value: JSON.stringify(all), updated_at: now() }, { onConflict: 'key' });
  return error ? fail(error.message) : { ok: true };
}

export async function monthlyHome(db: SupabaseClient): Promise<MonthlyHome> {
  const plans = await db.from('monthly_plans').select('*').order('created_at', { ascending: false });
  if (plans.error) return { offer: [], waiting: [] };
  const rows = (plans.data ?? []) as Row[];
  const all = await views(db, rows);
  const waiting = all.filter((p) => p.state === 'offered' || p.state === 'approved');

  const { data: done } = await db.from('portal_projects').select(PROJECT_COLS).not('completed_at', 'is', null).order('completed_at', { ascending: false });
  const skip = await dismissed(db);
  const finished = ((done ?? []) as Project[]).filter((p) => p.kind !== 'care' && p.kind !== 'social' && p.status !== 'lost' && !skip[p.id]);
  if (!finished.length) return { offer: [], waiting };
  const clients = [...new Set(finished.map((p) => p.client_id))];
  const [contacts, subs, estimates, invoices] = await Promise.all([
    db.from('crm_contacts').select('id, name, company, email, portal_client_id').in('portal_client_id', clients),
    db.from('portal_invoice_subscriptions').select('client_id').in('client_id', clients).in('status', ['active', 'paused']),
    db.from('estimates').select('title, crm_deal_id, line_items, selection, status, portal_client_id, crm_contact_id').not('crm_deal_id', 'is', null).limit(1000),
    db.from('portal_invoices').select('client_id, project_name, crm_deal_id, line_items, status').in('client_id', clients),
  ]);
  const contactIds = (contacts.data ?? []).map((c) => c.id as string);
  const { data: monthlyDeals } = contactIds.length
    ? await db.from('crm_deals').select('contact_id').in('contact_id', contactIds).eq('stage', 'won').is('closed_at', null).not('monthly_cents', 'is', null) : { data: [] };

  const offer: MonthlyHome['offer'] = [];
  for (const p of finished) {
    const c = (contacts.data ?? []).find((x) => x.portal_client_id === p.client_id);
    if (!c || offer.some((o) => o.contact_id === c.id)) continue;
    const theirs = rows.filter((r) => r.contact_id === c.id);
    // Running, waiting, or already offered (and answered) since this launched.
    if (all.some((v) => v.contact_id === c.id && ['active', 'paused', 'offered', 'approved'].includes(v.state))) continue;
    if (theirs.some((r) => r.status !== 'cancelled' && (r.source_project_id === p.id || r.created_at > p.completed_at!))) continue;
    if ((subs.data ?? []).some((s) => s.client_id === p.client_id) || (monthlyDeals ?? []).some((x) => x.contact_id === c.id)) continue;
    // Their own estimates and invoices only: two clients can have projects of the same name.
    const ests = ((estimates.data ?? []) as unknown as Billed[]).filter((e) => e.portal_client_id === p.client_id || e.crm_contact_id === c.id);
    const invs = ((invoices.data ?? []) as unknown as Billed[]).filter((i) => i.client_id === p.client_id);
    if (!isWebsite([p.name], linesFor(p, ests, invs))) continue;
    offer.push({ project_id: p.id, project_name: p.name, client_id: p.client_id, contact_id: c.id, client_name: c.company || c.name || c.email || 'Client', completed_at: p.completed_at! });
  }
  return { offer, waiting };
}

// ── Lauren: send, start, remind, cancel, end ─────────────────────────────────

export type PlanInput = {
  contact_id: string; source_project_id: string | null; finish_source: boolean; name: string; description: string; monthly_cents: number;
  regular_cents: number | null; discount_percent: number | null; hours_per_month: number | null; starts_on: string; minimum_months: number | null; note: string | null;
};

/** A name none of the client's projects has, so invoices and schedules (matched by name) never mix. */
async function freeName(db: SupabaseClient, contactId: string, base: string): Promise<string> {
  const { data: c } = await db.from('crm_contacts').select('portal_client_id').eq('id', contactId).maybeSingle();
  if (!c?.portal_client_id) return base;
  const { data } = await db.from('portal_projects').select('name').eq('client_id', c.portal_client_id);
  const taken = new Set((data ?? []).map((p) => p.name.trim().toLowerCase()));
  let name = base;
  for (let n = 2; taken.has(name.toLowerCase()); n++) name = `${base} ${n}`;
  return name;
}

async function create(db: SupabaseClient, input: PlanInput, status: 'offered' | 'approved'): Promise<Result<{ row: Row }>> {
  const current = await planForContact(db, input.contact_id);
  if (current) return fail(current.state === 'offered' ? `${current.name} is already waiting on their OK. Cancel that offer first.` : current.state === 'approved' ? `They already said yes to ${current.name}. Finish setting it up first.` : `They’re already on ${current.name}. End it first, then start the new plan.`, 409);
  if (input.source_project_id) {
    const { data: c } = await db.from('crm_contacts').select('portal_client_id').eq('id', input.contact_id).maybeSingle();
    const { data: p } = await db.from('portal_projects').select('client_id').eq('id', input.source_project_id).maybeSingle();
    if (!p || p.client_id !== c?.portal_client_id) return fail('That project isn’t this client’s.');
  }
  const kind = planKind(input.name);
  const name = planName(input.name);
  const { data, error } = await db.from('monthly_plans').insert({
    ...input, name, kind, status, starts_on: startFrom(input.starts_on), project_name: await freeName(db, input.contact_id, planProjectName(kind)),
    ...(status === 'approved' ? { approved_at: now(), approved_via: 'admin' } : {}),
  }).select('*').single();
  if (error) return fail(missing(error.message) ? NOT_READY : error.code === '23505' ? 'There’s already a plan waiting for them.' : error.message);
  return { ok: true, row: data as Row };
}

async function emailOffer(db: SupabaseClient, r: Row, again: boolean): Promise<Result<{ to: string }>> {
  const contact = await crmContact(db, r.contact_id);
  if (!contact?.email) return fail('Add their email address first.');
  const report = await deliver(db, contact, {
    subject: again ? `A reminder about your ${r.kind === 'retainer' ? 'website retainer' : 'website care plan'}` : r.kind === 'retainer' ? 'Your website retainer' : 'Your website care plan',
    eyebrow: r.kind === 'retainer' ? 'Website retainer' : 'Website care',
    headline: again
      ? `Your monthly plan is ready whenever you are: ${r.name}, ${price(r)}. It starts once you approve it.`
      : `Here’s how I’d keep your website looked after from here: ${r.name}, ${price(r)}. Take a look, and if it works for you, approve it on the page. Nothing is charged until you do.`,
    detail: [`What’s included: ${r.description}`, `Starts: ${longDay(startFrom(r.starts_on))}`, r.minimum_months ? `Minimum: ${r.minimum_months} months` : 'Month to month'].join('\n'),
    note: again ? null : r.note, ctaUrl: planLink(r), ctaLabel: 'See your plan', sms: null,
  }, { email: true, sms: false }, { fromInbox: true });
  if (report.email.status !== 'sent') return fail(report.email.error ?? 'The email did not send.');
  await db.from('monthly_plans').update({ sent_to: contact.email, sent_at: now(), updated_at: now() }).eq('id', r.id);
  await note(db, r, `${again ? 'Reminded them about' : 'Offered'} ${r.name}, ${price(r)}, from ${longDay(startFrom(r.starts_on))}`, 'email');
  return { ok: true, to: contact.email };
}

/** Emails them the plan to approve. If it can't be sent, nothing is kept. */
export async function sendPlan(db: SupabaseClient, input: PlanInput): Promise<Result<{ to: string }>> {
  const made = await create(db, input, 'offered');
  if (!made.ok) return made;
  const sent = await emailOffer(db, made.row, false);
  if (!sent.ok) await db.from('monthly_plans').delete().eq('id', made.row.id);
  return sent;
}

export async function remindPlan(db: SupabaseClient, id: string): Promise<Result<{ to: string }>> {
  const { data } = await db.from('monthly_plans').select('*').eq('id', id).eq('status', 'offered').maybeSingle();
  return data ? emailOffer(db, data as Row, true) : fail('That offer isn’t waiting any more.', 409);
}

export async function cancelPlan(db: SupabaseClient, id: string): Promise<Result> {
  const { data } = await db.from('monthly_plans').update({ status: 'cancelled', updated_at: now() }).eq('id', id).eq('status', 'offered').select('*');
  if (!data?.length) return fail('That offer isn’t waiting any more.', 409);
  await note(db, data[0] as Row, `Took back the offer of ${data[0].name}`);
  return { ok: true };
}

/** They already agreed: starts now. `tell`: the automatic payment offer, a plain confirmation, or nothing. */
export async function startAgreedPlan(db: SupabaseClient, input: PlanInput, tell: 'autopay' | 'confirm' | 'none'): Promise<Result<{ project_id: string; warning: string | null }>> {
  const made = await create(db, input, 'approved');
  if (!made.ok) return made;
  const r = await setUp(db, made.row.id);
  if (!r.ok) return fail(`${r.error} It’s saved: finish setting it up from Home or their profile.`);
  let warning: string | null = null;
  if (tell === 'autopay') {
    const offered = await offerAutopay(db, r.row.subscription_id!);
    if (!offered.ok) warning = `The plan is on, but the automatic payment offer didn’t go out: ${offered.error}`;
  } else if (tell === 'confirm') await confirmTo(db, r.row);
  return { ok: true, project_id: r.row.project_id!, warning };
}

/** "Finish setting it up" after a cut-off. */
export async function retryPlan(db: SupabaseClient, id: string): Promise<Result<{ project_id: string }>> {
  const r = await setUp(db, id);
  if (!r.ok) return r;
  if (r.first && r.row.approved_via === 'client') await confirmTo(db, r.row);
  return { ok: true, project_id: r.row.project_id! };
}

async function confirmTo(db: SupabaseClient, r: Row) {
  await notifyPortalClient(db, r.client_id!, {
    subject: `${r.name} is set up`, eyebrow: r.kind === 'retainer' ? 'Website retainer' : 'Website care',
    headline: `You’re all set: ${r.name}, ${price(r)}, starting ${longDay(r.starts_on)}.${r.pay_by === 'card' ? '' : ' Each month’s invoice comes by email, and you can pay it in your portal.'} What I do each month shows up under My Projects.`,
    detail: `What’s included: ${r.description}${r.terms_text && r.approved_via === 'client' ? `\nWhat you approved: “${r.terms_text}”` : ''}`,
    ctaUrl: `${SITE_URL}/portal/progress`, ctaLabel: 'Open your portal', sms: null,
  });
}

/** Stops the plan: no more invoices or charges, its deal closed and its project archived. What's already billed stays owed. */
export async function endPlan(db: SupabaseClient, id: string): Promise<Result> {
  const { data } = await db.from('monthly_plans').select('*').eq('id', id).eq('status', 'active').maybeSingle();
  const r = data as Row | null;
  if (!r) return fail('That plan isn’t running.', 409);
  if (r.subscription_id) {
    const { error } = await db.from('portal_invoice_subscriptions').update({ status: 'cancelled' }).eq('id', r.subscription_id);
    if (error) return fail(error.message);
    await stopAutopay(db, { subscriptionId: r.subscription_id }, 'admin').catch((e) => console.error('[monthly plan] card not removed', id, e));
  }
  if (r.deal_id) await closeDeal(db, r.deal_id, 'manual', `${r.name} ended`);
  const { error } = await db.from('monthly_plans').update({ status: 'ended', ended_at: now(), updated_at: now() }).eq('id', id);
  return error ? fail(error.message) : { ok: true };
}

// ── The set-up ───────────────────────────────────────────────────────────────

const duplicate = (e: { code?: string } | null) => e?.code === '23505';

/** approved → active: the login (if they have none), deal, project and recurring invoice. `first` only for the run that did it. */
async function setUp(db: SupabaseClient, id: string): Promise<Result<{ row: Row; first: boolean }>> {
  const { data } = await db.from('monthly_plans').select('*').eq('id', id).maybeSingle();
  const r = data as Row | null;
  if (!r) return fail('That plan is gone.', 404);
  if (r.status === 'active') return { ok: true, row: r, first: false };
  if (r.status !== 'approved') return fail('That plan hasn’t been approved.', 409);

  const client = await makePortalClient(db, r.contact_id);
  if (!client.ok) return client;

  // The deal: theirs once they've said yes, won by their first payment (065). Its insert makes the project (056).
  const { data: had } = await db.from('crm_deals').select('id').eq('id', r.id).maybeSingle();
  if (!had) {
    const { error } = await db.from('crm_deals').insert({
      id: r.id, contact_id: r.contact_id, title: await freeName(db, r.contact_id, planProjectName(r.kind)), stage: 'proposal', lead_stage: 'signed', source: 'manual',
      monthly_cents: r.monthly_cents, starts_on: startFrom(r.starts_on),
    });
    if (error && !duplicate(error)) return fail(error.message);
  }
  const project = await addDealProject(db, r.id);
  if (!project.ok) return project;
  const { data: p, error: pErr } = await db.from('portal_projects').update({ kind: 'care', status: 'in_progress', setup_done_at: now() }).eq('id', project.projectId).select('name').single();
  if (pErr) return fail(pErr.message);

  const start = startFrom(r.starts_on);
  const { error: sErr } = await db.from('portal_invoice_subscriptions').insert({
    id: r.id, client_id: client.portalId, project_name: p.name, invoice_prefix: 'INV', amount_cents: r.monthly_cents, status: 'active',
    day_of_month: Math.min(Number(start.slice(8)), 28), next_due_date: start, interval_unit: 'month', interval_count: 1, notes: r.name,
  });
  if (sErr && !duplicate(sErr)) return fail(sErr.message);
  const { data: sub } = await db.from('portal_invoice_subscriptions').select('next_due_date').eq('id', r.id).maybeSingle();

  // The website is done.
  if (r.source_project_id && r.finish_source) {
    const { data: src } = await db.from('portal_projects').select('completed_at, archived').eq('id', r.source_project_id).maybeSingle();
    if (src && !src.completed_at && !src.archived) await setProjectProgress(db, r.source_project_id, 100);
  }

  const { data: mine, error } = await db.from('monthly_plans').update({
    status: 'active', client_id: client.portalId, deal_id: r.id, project_id: project.projectId, subscription_id: r.id, project_name: p.name,
    starts_on: sub?.next_due_date ?? start, started_at: now(), updated_at: now(),
  }).eq('id', id).eq('status', 'approved').select('*');
  if (error) return fail(error.message);
  if (!mine?.length) {
    const { data: again } = await db.from('monthly_plans').select('*').eq('id', id).single();
    return { ok: true, row: again as Row, first: false };
  }
  const row = mine[0] as Row;
  await db.from('portal_activity').insert({ client_id: client.portalId, text: `${row.name} is set up: ${price(row)} from ${longDay(row.starts_on)}`, dot_color: '#0cf574', project_name: p.name });
  await note(db, row, `Moved to monthly: ${row.name}, ${price(row)} from ${longDay(row.starts_on)}${row.approved_via === 'client' ? `. Approved by ${row.approved_by}` : ''}`);
  return { ok: true, row, first: true };
}

// ── The client's page ────────────────────────────────────────────────────────

const sameKey = (a: string, b: string) => { const x = Buffer.from(a); const y = Buffer.from(b); return x.length === y.length && timingSafeEqual(x, y); };

async function load(db: SupabaseClient, id: string, token: string | undefined): Promise<Row | null> {
  if (!token || !/^[0-9a-f-]{36}$/i.test(id)) return null;
  const { data, error } = await db.from('monthly_plans').select('*').eq('id', id).maybeSingle();
  return !error && data && sameKey((data as Row).access_token, token) ? data as Row : null;
}

export type ClientPlan = {
  id: string; state: 'open' | 'approved' | 'declined'; kind: 'care' | 'retainer'; name: string; description: string; monthly_cents: number;
  regular_cents: number | null; discount_percent: number | null; hours_per_month: number | null; starts_on: string; minimum_months: number | null; note: string | null;
  terms: string; consent: string; email: string | null;
  /** After their yes: a card on file, one still to add, or paying by invoice. */
  paying: { by: 'card'; card: string } | { by: 'add_card' } | { by: 'invoice' } | null;
};

/** The plan as the client sees it. Null: a wrong link, or one taken back or ended. */
export async function clientPlan(db: SupabaseClient, id: string, token: string | undefined): Promise<ClientPlan | null> {
  const r = await load(db, id, token);
  if (!r || r.status === 'cancelled' || r.status === 'ended') return null;
  const state = r.status === 'offered' ? 'open' as const : r.status === 'declined' ? 'declined' as const : 'approved' as const;
  const { data: sub } = r.subscription_id ? await db.from('portal_invoice_subscriptions').select('*').eq('id', r.subscription_id).maybeSingle() : { data: null };
  // Stopped from its deal or schedule since.
  if (r.status === 'active' && (!sub || sub.status === 'cancelled')) return null;
  const start = state === 'open' ? startFrom(r.starts_on) : sub?.next_due_date ?? r.starts_on;
  let paying: ClientPlan['paying'] = null;
  if (r.status === 'active') {
    const { data: auto } = await db.from('autopay').select('status, card_brand, card_last4').eq('subscription_id', r.subscription_id).maybeSingle();
    paying = auto?.status === 'active' ? { by: 'card', card: `${auto.card_brand ? auto.card_brand[0].toUpperCase() + auto.card_brand.slice(1) : 'Card'} ending ${auto.card_last4 ?? ''}` }
      : auto?.status === 'offered' && sub?.status === 'active' ? { by: 'add_card' } : { by: 'invoice' };
  }
  const cents = sub?.amount_cents ?? r.monthly_cents;
  return {
    id: r.id, state, kind: r.kind, name: r.name, description: r.description, monthly_cents: cents,
    regular_cents: cents === r.monthly_cents ? r.regular_cents : null, discount_percent: cents === r.monthly_cents && r.discount_percent !== null ? Number(r.discount_percent) : null,
    hours_per_month: r.hours_per_month === null ? null : Number(r.hours_per_month), starts_on: state === 'open' ? start : r.starts_on, minimum_months: r.minimum_months, note: r.note,
    terms: state === 'open' ? termsText(r, start) : r.terms_text ?? termsText(r, r.starts_on),
    consent: consentText({ amount_cents: cents, interval_unit: 'month', interval_count: 1, next_due_date: start, project_name: r.project_name }),
    email: r.sent_to, paying,
  };
}

export async function markViewed(db: SupabaseClient, id: string) {
  await db.from('monthly_plans').update({ viewed_at: now() }).eq('id', id).eq('status', 'offered').is('viewed_at', null);
}

type Who = { ip: string | null; userAgent: string | null; origin: string };

/** Their yes. Everything is set up straight away; with a card, answers with Stripe's page to save it. */
export async function approvePlan(db: SupabaseClient, id: string, token: string, input: { name: string; pay_by: 'card' | 'invoice'; monthly_cents: number; starts_on: string }, who: Who): Promise<Result<{ url?: string; note?: string }>> {
  const r = await load(db, id, token);
  if (!r || r.status === 'cancelled' || r.status === 'ended') return fail('This plan isn’t available any more. Reply to the email it came in and I’ll help.', 404);
  if (r.status === 'declined') return fail('This plan was turned down. Reply to the email it came in and I’ll reopen it.', 409);
  if (r.status === 'offered') {
    const start = startFrom(r.starts_on);
    if (input.monthly_cents !== r.monthly_cents || input.starts_on !== start) return fail('This plan has changed since you opened it. Refresh the page and check it again.', 409);
    const { error } = await db.from('monthly_plans').update({
      status: 'approved', approved_at: now(), approved_via: 'client', approved_by: input.name, approved_ip: who.ip, approved_user_agent: who.userAgent?.slice(0, 400) ?? null,
      pay_by: input.pay_by, starts_on: start, terms_text: termsText(r, start), updated_at: now(),
    }).eq('id', id).eq('status', 'offered');
    if (error) return fail('I couldn’t record that. Please try again.', 500);
  }
  const made = await setUp(db, id).catch((e) => fail(e instanceof Error ? e.message : 'error'));
  const client = await whoIs(db, r.contact_id);
  if (!made.ok) {
    console.error('[monthly plan] set-up not finished', id, made.error);
    await tellLauren(`${client} approved ${r.name}: finish setting it up`, `${client} approved ${r.name} (${price(r)}), but setting it up stopped: ${made.error}\n\nOpen Home and press “Finish setting it up”:\n${SITE_URL}/admin`, `${client} approved ${r.name}, but its set-up needs finishing: ${SITE_URL}/admin`);
    return { ok: true, note: 'Thank you! Your plan is approved, and I’ll email you once it’s set up.' };
  }
  if (made.first) {
    const by = made.row.pay_by === 'card' ? 'They chose to pay automatically by card; you’ll hear when the card is saved.' : 'They chose to pay each invoice themselves.';
    await tellLauren(`${client} approved ${r.name}`, `${made.row.approved_by} approved ${r.name}: ${price(r)} from ${longDay(made.row.starts_on)}. ${by}\n\nThe monthly project, recurring invoice and deal are set up:\n${SITE_URL}/admin/projects/${made.row.project_id}`, `${client} approved ${r.name}, ${price(r)}. ${SITE_URL}/admin/projects/${made.row.project_id}`);
    await confirmTo(db, made.row);
  }
  if (made.row.pay_by !== 'card' || !made.first) return { ok: true };
  const card = await planCard(db, id, token, made.row.monthly_cents, who, true);
  return card.ok ? card : { ok: true, note: 'Your plan is approved. The card page didn’t open, so please try adding your card again below.' };
}

/** Stripe's page to save a card for the plan. The box they tick is the automatic payment wording. */
export async function planCard(db: SupabaseClient, id: string, token: string, cents: number, who: Who, first = false): Promise<Result<{ url?: string }>> {
  const r = await load(db, id, token);
  if (!r || r.status !== 'active' || !r.subscription_id || !r.client_id) return fail('This plan isn’t running.', 409);
  const stripe = stripeClient();
  if (!stripe) return fail('Cards are unavailable right now. Please try again later.', 503);
  if (first) {
    const ready = await offerAutopay(db, r.subscription_id, { quiet: true });
    if (!ready.ok) return ready;
  }
  const { data: auto } = await db.from('autopay').select('id').eq('subscription_id', r.subscription_id).maybeSingle();
  if (!auto) return fail('Automatic payments aren’t set up for this. Reply to my email and I’ll turn them on.', 409);
  const back = `${who.origin}/plan/${r.id}?t=${r.access_token}`;
  return startSetup(db, stripe, {
    id: auto.id, clientId: r.client_id, agreed: true, amountCents: cents, ip: who.ip, userAgent: who.userAgent, origin: who.origin,
    back: { done: `${back}&setup_id={CHECKOUT_SESSION_ID}`, cancel: back },
  });
}

/** Who a finished card page has to belong to. */
export async function planClient(db: SupabaseClient, id: string, token: string): Promise<string | null> {
  return (await load(db, id, token))?.client_id ?? null;
}

export async function declinePlan(db: SupabaseClient, id: string, token: string, reason: string | null): Promise<Result> {
  const r = await load(db, id, token);
  if (!r) return fail('This link isn’t working.', 404);
  if (r.status === 'declined') return { ok: true };
  const { data } = await db.from('monthly_plans').update({ status: 'declined', declined_at: now(), decline_reason: reason, updated_at: now() }).eq('id', id).eq('status', 'offered').select('id');
  if (!data?.length) return fail('This plan has already been answered.', 409);
  const client = await whoIs(db, r.contact_id);
  await note(db, r, `Said no to ${r.name}${reason ? `: “${reason}”` : ''}`);
  await tellLauren(`${client} said no to ${r.name}`, `${client} said no to ${r.name} (${price(r)}).${reason ? `\n\nTheir reason: ${reason}` : ''}\n\n${SITE_URL}/admin?contact=${r.contact_id}`, `${client} said no to ${r.name}${reason ? `: “${reason.slice(0, 120)}”` : '.'}`);
  return { ok: true };
}
