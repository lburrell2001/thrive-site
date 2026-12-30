// Automatic payments on recurring invoices (migration 104): the offer, the
// client's yes and saved card, and the charges.
//
// It must never charge twice, or without a yes that covers the amount:
//   * one autopay_charges row per invoice (unique), so one automatic payment;
//   * a run claims a row (scheduled → processing) before it calls Stripe;
//   * each try has its own Stripe idempotency key, and a row left "processing"
//     (a crash, a timeout) is settled by asking Stripe what happened — never by
//     making a new payment while the last one is unknown;
//   * just before charging: the invoice is still owed, their yes covers it, the
//     schedule is running, and any checkout page open for it is closed.
// Keep that order.

import 'server-only';
import Stripe from 'stripe';
import type { SupabaseClient } from '@supabase/supabase-js';
import { tellLauren } from './agencyNotify';
import { chargeTime, consentText, covered, everyLabel, longDay, retryAt, usd, type AutopayView, type Schedule } from './autopay';
import { notifyPortalClient, portalContact, type ClientMessage } from './clientNotify';
import { dueNow, type DepositFields } from './invoiceDeposit';
import { sendPaymentReceipt } from './paymentReceipt';
import { projectChecklistFromInvoice } from './projectWork';
import { SITE_URL } from './seo';

const BILLING = `${SITE_URL}/portal/invoices`;
/** A request to Stripe is given this long before another run asks what happened to it. */
const STALE_MS = 10 * 60_000;
/** An invoice older than this (a schedule restarted late) is emailed, never charged by itself. */
const FRESH_DAYS = 3;
/** The "coming up" email goes this many days before. */
const NOTICE_DAYS = 3;

export function stripeClient(): Stripe | null {
  const key = process.env.STRIPE_SECRET_KEY;
  return key ? new Stripe(key, { apiVersion: '2026-03-25.dahlia' as never }) : null;
}

type Sub = Schedule & { id: string; client_id: string; status: string; project_name: string };
type Row = {
  id: string; subscription_id: string; client_id: string; status: 'offered' | 'active' | 'off';
  agreed_cents: number | null; agreed_interval_unit: string | null; agreed_interval_count: number | null;
  consent_text: string | null; consented_at: string | null;
  stripe_customer_id: string | null; stripe_payment_method_id: string | null;
  card_brand: string | null; card_last4: string | null; card_exp_month: number | null; card_exp_year: number | null;
  setup_session_id: string | null; reminded_for: string | null; stopped_by: 'client' | 'admin' | null;
  portal_invoice_subscriptions?: Sub | null;
};
type Charge = {
  id: string; autopay_id: string; client_id: string; invoice_id: string; amount_cents: number; status: string; attempts: number;
  next_attempt_at: string | null; claimed_at: string | null; stripe_customer_id: string | null; stripe_payment_method_id: string | null; last_error: string | null; created_at: string;
};
type Invoice = DepositFields & { id: string; client_id: string; invoice_number: string; project_name: string | null; contract_hold_id?: string | null; subscription_id: string | null };

export type Result<T = object> = ({ ok: true } & T) | { ok: false; error: string; status?: number };

const missing = (m?: string) => !!m && /autopay/.test(m) && /does not exist|schema cache|could not find/i.test(m);
export const NOT_READY = 'Run migration 104 in Supabase to turn on automatic payments.';
const now = () => new Date().toISOString();
const WITH_SUB = '*, portal_invoice_subscriptions ( id, client_id, project_name, amount_cents, interval_unit, interval_count, next_due_date, status )';
const cardName = (r: Pick<Row, 'card_brand' | 'card_last4'>) => `${r.card_brand ? r.card_brand[0].toUpperCase() + r.card_brand.slice(1) : 'card'} ending ${r.card_last4 ?? '••••'}`;

async function activity(db: SupabaseClient, clientId: string, text: string, color: string, project?: string | null) {
  await db.from('portal_activity').insert({ client_id: clientId, text, dot_color: color, project_name: project ?? null });
}
async function clientName(db: SupabaseClient, clientId: string): Promise<string> {
  const { data } = await db.from('portal_clients').select('full_name, company_name').eq('id', clientId).maybeSingle();
  return data?.company_name || data?.full_name || 'A client';
}

// ── Reading ──────────────────────────────────────────────────────────────────

/** A client's automatic payments (empty before 104). Stopped schedules are left out. */
export async function autopayFor(db: SupabaseClient, clientId: string): Promise<AutopayView[]> {
  const { data, error } = await db.from('autopay').select(WITH_SUB).eq('client_id', clientId).order('created_at');
  if (error) return [];
  const rows = ((data ?? []) as unknown as Row[]).filter((r) => r.portal_invoice_subscriptions && r.portal_invoice_subscriptions.status !== 'cancelled');
  if (!rows.length) return [];
  const { data: declined } = await db.from('autopay_charges')
    .select('autopay_id, invoice_id, amount_cents, status, next_attempt_at, last_error, portal_invoices ( invoice_number, status )')
    .in('autopay_id', rows.map((r) => r.id)).in('status', ['scheduled', 'failed']).not('last_error', 'is', null).order('created_at', { ascending: false });
  const problems = (declined ?? []) as unknown as { autopay_id: string; invoice_id: string; amount_cents: number; status: string; next_attempt_at: string | null; portal_invoices: { invoice_number: string; status: string } | null }[];
  return rows.map((r) => {
    const s = r.portal_invoice_subscriptions!;
    const p = problems.find((x) => x.autopay_id === r.id && x.portal_invoices && x.portal_invoices.status !== 'paid');
    return {
      id: r.id, subscription_id: r.subscription_id, status: r.status, amount_cents: s.amount_cents, every: everyLabel(s), next_date: s.next_due_date,
      project_name: s.project_name, running: s.status === 'active',
      card: r.stripe_payment_method_id && r.status !== 'off' ? { brand: r.card_brand ?? 'card', last4: r.card_last4 ?? '', exp: r.card_exp_month ? `${String(r.card_exp_month).padStart(2, '0')}/${String(r.card_exp_year).slice(-2)}` : '' } : null,
      consent: consentText(s), consented_at: r.consented_at, stopped_by: r.stopped_by,
      problem: p ? { invoice_id: p.invoice_id, invoice_number: p.portal_invoices!.invoice_number, amount_cents: p.amount_cents, retry_on: r.status !== 'off' && p.status === 'scheduled' ? p.next_attempt_at : null } : null,
    };
  });
}

// ── Lauren: offer and stop ───────────────────────────────────────────────────

/** Offers automatic payments on a schedule (again = a reminder, or a new yes for a new amount). */
export async function offerAutopay(db: SupabaseClient, subscriptionId: string, opts: { /** They're adding a card right now (a monthly plan, 105): no email. */ quiet?: boolean } = {}): Promise<Result> {
  const { data: sub } = await db.from('portal_invoice_subscriptions').select('*').eq('id', subscriptionId).maybeSingle();
  const s = sub as Sub | null;
  if (!s) return { ok: false, error: 'That schedule is gone.' };
  if (s.status !== 'active') return { ok: false, error: 'Resume the schedule first.' };
  if (!(s.amount_cents >= 50)) return { ok: false, error: 'Stripe can’t charge less than $0.50.' };
  const { data: had, error } = await db.from('autopay').select('*').eq('subscription_id', s.id).maybeSingle();
  if (error) return { ok: false, error: missing(error.message) ? NOT_READY : error.message };
  const row = had as Row | null;
  if (row?.status === 'active' && covered(row, s)) return { ok: false, error: 'Automatic payments are already on for this.' };
  const saved = row
    ? await db.from('autopay').update({ status: 'offered', offered_at: now(), stopped_at: null, stopped_by: null, updated_at: now() }).eq('id', row.id)
    : await db.from('autopay').insert({ subscription_id: s.id, client_id: s.client_id });
  if (saved.error) return { ok: false, error: saved.error.message };
  if (opts.quiet) return { ok: true };
  await notifyPortalClient(db, s.client_id, {
    subject: `Set up automatic payments${s.project_name ? ` for ${s.project_name}` : ''}`,
    eyebrow: 'Automatic payments',
    headline: `You can have your ${usd(s.amount_cents)} payment made for you ${everyLabel(s)}, so there’s nothing to remember. Add a card once, and I’ll email you before each payment.`,
    detail: `${usd(s.amount_cents)} ${everyLabel(s)}, starting ${longDay(s.next_due_date)}. It’s optional: you can keep paying each invoice yourself, and you can turn it off any time on your Billing page.`,
    ctaUrl: `${BILLING}?autopay=1`, ctaLabel: 'Set up automatic payments',
    sms: `You can set up automatic payments of ${usd(s.amount_cents)} ${everyLabel(s)}. It's optional:`,
  });
  await activity(db, s.client_id, `Automatic payments offered: ${usd(s.amount_cents)} ${everyLabel(s)}`, '#3943b7', s.project_name);
  return { ok: true };
}

/** Turns it off: nothing more is charged, waiting charges are cancelled and the card is removed from Stripe. */
export async function stopAutopay(db: SupabaseClient, where: { id?: string; subscriptionId?: string; clientId?: string }, by: 'client' | 'admin', stripe = stripeClient()): Promise<Result> {
  let q = db.from('autopay').select(WITH_SUB);
  q = where.id ? q.eq('id', where.id) : q.eq('subscription_id', where.subscriptionId ?? '');
  if (where.clientId) q = q.eq('client_id', where.clientId);
  const { data, error } = await q.maybeSingle();
  if (error || !data) return { ok: false, error: missing(error?.message) ? NOT_READY : 'That isn’t set up.', status: 404 };
  const row = data as unknown as Row;
  if (row.status === 'off') return { ok: true };
  // Off first: a run checks this right before it charges.
  const off = await db.from('autopay').update({ status: 'off', stopped_at: now(), stopped_by: by, stripe_payment_method_id: null, setup_session_id: null, updated_at: now() }).eq('id', row.id);
  if (off.error) return { ok: false, error: off.error.message };
  await db.from('autopay_charges').update({ status: 'cancelled', next_attempt_at: null, updated_at: now() }).eq('autopay_id', row.id).eq('status', 'scheduled');
  await dropCard(db, stripe, row.stripe_payment_method_id);
  const s = row.portal_invoice_subscriptions;
  const what = s ? `${usd(s.amount_cents)} ${everyLabel(s)}` : 'their schedule';
  await activity(db, row.client_id, `Automatic payments turned off${by === 'client' ? ' by you' : ''}: ${what}`, '#141414', s?.project_name);
  if (row.status === 'active') {
    const ended = s?.status === 'cancelled';
    await notifyPortalClient(db, row.client_id, {
      subject: 'Automatic payments are off', eyebrow: 'Automatic payments',
      headline: ended ? `Your recurring payments of ${what} have ended. Nothing more will be charged for them, and your saved card has been removed.`
        : `Automatic payments of ${what} are off, and your card has been removed. New invoices still come by email, and you can pay them on your Billing page.`,
      ctaUrl: BILLING, ctaLabel: 'Open Billing', sms: null,
    });
    if (by === 'client') {
      const who = await clientName(db, row.client_id);
      await tellLauren(`${who} turned off automatic payments`, `${who} turned off automatic payments (${what}${s?.project_name ? `, ${s.project_name}` : ''}). Their invoices are still made on schedule and emailed to them to pay.\n\n${SITE_URL}/admin?portal=${row.client_id}&panel=money`, `${who} turned off automatic payments (${what}).`);
    }
  }
  return { ok: true };
}

/** Removes a saved card from Stripe once no schedule uses it. Never stops anything if Stripe is down. */
async function dropCard(db: SupabaseClient, stripe: Stripe | null, card: string | null) {
  if (!card || !stripe) return;
  const { data: still } = await db.from('autopay').select('id').eq('stripe_payment_method_id', card).limit(1);
  // A payment with Stripe right now still needs it.
  const { data: busy } = await db.from('autopay_charges').select('id').eq('stripe_payment_method_id', card).eq('status', 'processing').limit(1);
  if (still?.length || busy?.length) return;
  await stripe.paymentMethods.detach(card).catch((e) => console.error('[autopay] card not removed at Stripe', (e as Error).message));
}

/** Changes what a schedule bills from now on. More than they agreed to asks them again; nothing is charged until they say yes. */
export async function setScheduleAmount(db: SupabaseClient, subscriptionId: string, cents: number): Promise<Result<{ asked: boolean }>> {
  if (!Number.isInteger(cents) || cents < 50) return { ok: false, error: 'Type an amount of at least $0.50.' };
  const { data: s, error } = await db.from('portal_invoice_subscriptions').update({ amount_cents: cents }).eq('id', subscriptionId).neq('status', 'cancelled').select('*').maybeSingle();
  if (error || !s) return { ok: false, error: error?.message ?? 'That schedule is gone.' };
  const { data: row } = await db.from('autopay').select('*').eq('subscription_id', subscriptionId).maybeSingle();
  if (!row || row.status !== 'active' || covered(row as Row, s as Sub)) return { ok: true, asked: false };
  if (s.status !== 'active') return { ok: true, asked: false };
  const asked = await offerAutopay(db, subscriptionId);
  return asked.ok ? { ok: true, asked: true } : asked;
}

// ── The client: say yes, save a card ─────────────────────────────────────────

async function customerFor(db: SupabaseClient, stripe: Stripe, clientId: string): Promise<string> {
  const { data } = await db.from('autopay').select('stripe_customer_id').eq('client_id', clientId).not('stripe_customer_id', 'is', null).limit(1).maybeSingle();
  if (data?.stripe_customer_id) return data.stripe_customer_id as string;
  const c = await portalContact(db, clientId);
  const made = await stripe.customers.create({ ...(c?.email ? { email: c.email } : {}), ...(c?.name ? { name: c.name } : {}), metadata: { clientId } }, { idempotencyKey: `autopay-customer-${clientId}` });
  return made.id;
}

/**
 * Their yes (`agreed`, to the amount they were shown), or just a new card
 * (`cardOnly`, when it's already on). Answers with Stripe's page for the card,
 * or done when a card on file is used again.
 */
export async function startSetup(db: SupabaseClient, stripe: Stripe, opts: {
  id: string; clientId: string; cardOnly?: boolean; useSavedCard?: boolean; agreed?: boolean; amountCents?: number; ip: string | null; userAgent: string | null; origin: string;
  /** Where Stripe returns to (default: their Billing page). */
  back?: { done: string; cancel: string };
}): Promise<Result<{ url?: string; done?: boolean }>> {
  const { data } = await db.from('autopay').select(WITH_SUB).eq('id', opts.id).eq('client_id', opts.clientId).maybeSingle();
  const row = data as unknown as Row | null;
  const s = row?.portal_invoice_subscriptions;
  if (!row || !s || row.status === 'off' || s.status !== 'active') return { ok: false, error: 'Automatic payments aren’t available for this right now. Ask me and I’ll turn them on.', status: 409 };
  if (opts.cardOnly ? row.status !== 'active' : row.status !== 'offered') return { ok: false, error: 'This has changed. Refresh the page and try again.', status: 409 };
  if (!opts.cardOnly) {
    if (!opts.agreed) return { ok: false, error: 'Tick the box to agree first.', status: 400 };
    if (opts.amountCents !== s.amount_cents) return { ok: false, error: 'The amount has changed since you opened this page. Refresh it and check the new amount.', status: 409 };
    // The yes is written down now; nothing is charged until the card is saved too (status active).
    const { error } = await db.from('autopay').update({
      agreed_cents: s.amount_cents, agreed_interval_unit: s.interval_unit ?? 'month', agreed_interval_count: s.interval_count ?? 1,
      consent_text: consentText(s), consented_at: now(), consent_ip: opts.ip, consent_user_agent: opts.userAgent?.slice(0, 400) ?? null, updated_at: now(),
    }).eq('id', row.id).eq('status', 'offered');
    if (error) return { ok: false, error: 'That couldn’t be saved. Please try again.', status: 500 };
    if (opts.useSavedCard && row.stripe_customer_id && row.stripe_payment_method_id) {
      const on = await turnOn(db, row.id, {});
      return on ? { ok: true, done: true } : { ok: false, error: 'This has changed. Refresh the page and try again.', status: 409 };
    }
  }
  const customer = row.stripe_customer_id ?? await customerFor(db, stripe, row.client_id);
  const session = await stripe.checkout.sessions.create({
    mode: 'setup', payment_method_types: ['card'], customer,
    // Link (and paying by bank through it) shows even with cards only, and doesn't save a card we can charge.
    wallet_options: { link: { display: 'never' } },
    success_url: opts.back?.done ?? `${opts.origin}/portal/invoices?autopay=done&setup_id={CHECKOUT_SESSION_ID}`,
    cancel_url: opts.back?.cancel ?? `${opts.origin}/portal/invoices?autopay=1`,
    metadata: { autopayId: row.id, clientId: row.client_id, amount: String(s.amount_cents) },
    setup_intent_data: { description: `Automatic payments: ${usd(s.amount_cents)} ${everyLabel(s)}`, metadata: { autopayId: row.id, clientId: row.client_id } },
  });
  const { error } = await db.from('autopay').update({ stripe_customer_id: customer, updated_at: now() }).eq('id', row.id);
  if (error || !session.url) return { ok: false, error: 'That couldn’t be started. Please try again.', status: 500 };
  return { ok: true, url: session.url };
}

/** offered → active. True only for the call that did it. */
async function turnOn(db: SupabaseClient, id: string, card: Record<string, unknown>): Promise<boolean> {
  const { data: cur } = await db.from('autopay').select(WITH_SUB).eq('id', id).maybeSingle();
  const row = cur as unknown as Row | null;
  const s = row?.portal_invoice_subscriptions;
  if (!row || !s || s.status !== 'active' || !row.consented_at || !covered(row, s)) return false;
  // The confirmation below names the first payment, so it's also the notice for one that's days away.
  const soon = s.next_due_date <= addDays(today(), NOTICE_DAYS);
  const { data, error } = await db.from('autopay').update({ ...card, status: 'active', stopped_at: null, stopped_by: null, ...(soon ? { reminded_for: s.next_due_date } : {}), updated_at: now() })
    .eq('id', id).eq('status', 'offered').select(WITH_SUB);
  if (error) console.error('[autopay] not turned on', id, error.message);
  const on = (data?.[0] ?? null) as unknown as Row | null;
  if (!on) return false;
  const what = `${usd(s.amount_cents)} ${everyLabel(s)}`;
  await activity(db, on.client_id, `Automatic payments are on: ${what}, ${cardName(on)}`, '#0cf574', s.project_name);
  await notifyPortalClient(db, on.client_id, {
    subject: `Automatic payments are on: ${what}`, eyebrow: 'Automatic payments',
    headline: `You’re all set. ${what[0].toUpperCase() + what.slice(1)} will be charged to your ${cardName(on)}, starting ${longDay(s.next_due_date)}. You’ll get an email before each payment and a receipt after.`,
    detail: `What you agreed to: “${on.consent_text}”`, ctaUrl: BILLING, ctaLabel: 'See or change this', sms: null,
  });
  const who = await clientName(db, on.client_id);
  await tellLauren(`${who} turned on automatic payments`, `${who} turned on automatic payments: ${what}${s.project_name ? ` for ${s.project_name}` : ''}. First payment ${longDay(s.next_due_date)}.\n\n${SITE_URL}/admin?portal=${on.client_id}&panel=money`, `${who} turned on automatic payments: ${what}, from ${longDay(s.next_due_date)}.`);
  return true;
}

/** The card is saved (webhook and the return page both call this; it counts once). Only what Stripe reports is trusted. */
export async function finishSetup(db: SupabaseClient, stripe: Stripe, sessionId: string, clientId?: string): Promise<Result> {
  const session = await stripe.checkout.sessions.retrieve(sessionId, { expand: ['setup_intent.payment_method'] });
  const id = session.metadata?.autopayId;
  if (session.mode !== 'setup' || session.status !== 'complete' || !id) return { ok: false, error: 'Your card wasn’t saved. Please try again.', status: 400 };
  const { data } = await db.from('autopay').select('*').eq('id', id).maybeSingle();
  const row = data as Row | null;
  if (!row || row.client_id !== session.metadata?.clientId || (clientId && row.client_id !== clientId)) return { ok: false, error: 'Not found', status: 404 };
  if (row.setup_session_id === session.id) return { ok: true };
  const intent = session.setup_intent as Stripe.SetupIntent | null;
  const pm = intent && typeof intent === 'object' ? intent.payment_method as Stripe.PaymentMethod | null : null;
  const customer = typeof session.customer === 'string' ? session.customer : session.customer?.id;
  if (intent?.status !== 'succeeded' || !pm || typeof pm !== 'object' || !pm.card || !customer || customer !== row.stripe_customer_id) return { ok: false, error: 'Your card wasn’t saved. Please try again.', status: 400 };
  // Turned off while they were on Stripe's page: keep nothing.
  if (row.status === 'off') { await dropCard(db, stripe, pm.id); return { ok: false, error: 'Automatic payments were turned off. Your card wasn’t kept.', status: 409 }; }

  const card = { stripe_payment_method_id: pm.id, card_brand: pm.card.brand, card_last4: pm.card.last4, card_exp_month: pm.card.exp_month, card_exp_year: pm.card.exp_year, setup_session_id: session.id };
  if (row.status === 'offered') {
    // The price moved while they were away: their yes was for another amount, so it asks again.
    if (Number(session.metadata?.amount) !== row.agreed_cents) { await dropCard(db, stripe, pm.id); return { ok: false, error: 'The amount changed while you were adding your card. Please check it and agree again.', status: 409 }; }
    if (await turnOn(db, row.id, card)) { if (row.stripe_payment_method_id !== pm.id) await dropCard(db, stripe, row.stripe_payment_method_id); return { ok: true }; }
    const { data: again } = await db.from('autopay').select('status, setup_session_id').eq('id', row.id).maybeSingle();
    return again?.setup_session_id === session.id ? { ok: true } : { ok: false, error: 'This has changed. Refresh the page and try again.', status: 409 };
  }
  // Already on: a new card.
  const { data: swapped } = await db.from('autopay').update({ ...card, updated_at: now() }).eq('id', row.id).eq('status', 'active').or(`setup_session_id.is.null,setup_session_id.neq.${session.id}`).select('id');
  if (!swapped?.length) return { ok: true };
  if (row.stripe_payment_method_id !== pm.id) await dropCard(db, stripe, row.stripe_payment_method_id);
  // A payment the old card was refused for: the new one is tried tomorrow, unless they pay it first.
  const { data: failed } = await db.from('autopay_charges').select('id, attempts, created_at').eq('autopay_id', row.id).eq('status', 'failed').gte('created_at', new Date(Date.now() - 30 * 86_400_000).toISOString());
  for (const c of failed ?? []) await db.from('autopay_charges').update({ status: 'scheduled', next_attempt_at: chargeTime(addDays(today(), 1)), updated_at: now() }).eq('id', c.id).eq('status', 'failed');
  await activity(db, row.client_id, `Card for automatic payments changed to ${cardName({ card_brand: pm.card.brand, card_last4: pm.card.last4 })}`, '#3943b7');
  return { ok: true };
}

// ── A new invoice on a schedule ──────────────────────────────────────────────

const today = () => new Date().toISOString().slice(0, 10);
const addDays = (ymd: string, n: number) => new Date(Date.parse(`${ymd}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

/** The invoice a schedule just made: queued to be charged when that's on and covered, else emailed to them to pay. */
export async function invoiceMade(db: SupabaseClient, sub: Sub, invoice: { id: string; invoice_number: string; amount_cents: number; due_date: string; project_name: string | null }): Promise<'charge' | 'email'> {
  const { data } = await db.from('autopay').select('*').eq('subscription_id', sub.id).eq('status', 'active').maybeSingle();
  const row = data as Row | null;
  const fresh = invoice.due_date >= addDays(today(), -FRESH_DAYS);
  if (row && fresh && covered(row, { ...sub, amount_cents: invoice.amount_cents })) {
    const { error } = await db.from('autopay_charges').insert({ autopay_id: row.id, client_id: row.client_id, invoice_id: invoice.id, amount_cents: invoice.amount_cents, next_attempt_at: chargeTime(invoice.due_date) });
    if (!error) return 'charge';
    console.error('[autopay] charge not queued', invoice.id, error.message);
  }
  const message: ClientMessage = {
    subject: `Invoice ${invoice.invoice_number} — ${usd(invoice.amount_cents)} due`, eyebrow: 'New invoice',
    headline: `Your invoice ${invoice.invoice_number}${invoice.project_name ? ` for ${invoice.project_name}` : ''} is ready: ${usd(invoice.amount_cents)}, due ${longDay(invoice.due_date)}.`,
    ctaUrl: BILLING, ctaLabel: 'View and pay', sms: `Invoice ${invoice.invoice_number} for ${usd(invoice.amount_cents)} is ready to pay.`,
  };
  await notifyPortalClient(db, sub.client_id, message);
  return 'email';
}

/** "On February 1, $150 will be charged to your Visa ending 4242" — once per payment, a few days before. */
export async function sendAutopayNotices(db: SupabaseClient): Promise<number> {
  const { data, error } = await db.from('autopay').select(WITH_SUB).eq('status', 'active');
  if (error) return 0;
  let sent = 0;
  for (const row of (data ?? []) as unknown as Row[]) {
    const s = row.portal_invoice_subscriptions;
    if (!s || s.status !== 'active' || row.reminded_for === s.next_due_date || !covered(row, s)) continue;
    if (s.next_due_date <= today() || s.next_due_date > addDays(today(), NOTICE_DAYS)) continue;
    const { data: mine } = await db.from('autopay').update({ reminded_for: s.next_due_date }).eq('id', row.id).or(`reminded_for.is.null,reminded_for.neq.${s.next_due_date}`).select('id');
    if (!mine?.length) continue;
    const expires = row.card_exp_year && row.card_exp_month ? new Date(Date.UTC(row.card_exp_year, row.card_exp_month, 1)).toISOString().slice(0, 10) : null;
    await notifyPortalClient(db, row.client_id, {
      subject: `Coming up: ${usd(s.amount_cents)} on ${longDay(s.next_due_date)}`, eyebrow: 'Automatic payment coming up',
      headline: `On ${longDay(s.next_due_date)}, ${usd(s.amount_cents)}${s.project_name ? ` for ${s.project_name}` : ''} will be charged to your ${cardName(row)}. There’s nothing you need to do.`,
      detail: expires && expires <= s.next_due_date ? 'That card has expired or is about to. Please change it on your Billing page first.' : 'To change your card or turn this off, open your Billing page before then.',
      ctaUrl: BILLING, ctaLabel: 'Open Billing', sms: null,
    });
    sent++;
  }
  return sent;
}

// ── Charging ─────────────────────────────────────────────────────────────────

/** Every automatic payment that's due, and any left unsettled. Run every 15 minutes. */
export async function runAutopay(db: SupabaseClient, stripe: Stripe | null = stripeClient()): Promise<{ paid: number; declined: number; other: number }> {
  const out = { paid: 0, declined: 0, other: 0 };
  if (!stripe) return out;
  // Schedules that ended (stopped, the deal closed or lost): off, and the card goes.
  const { data: ended } = await db.from('autopay').select('id, portal_invoice_subscriptions!inner ( status )').neq('status', 'off').eq('portal_invoice_subscriptions.status', 'cancelled').limit(20);
  for (const e of ended ?? []) await stopAutopay(db, { id: e.id as string }, 'admin', stripe).catch((x) => console.error('[autopay] not ended', x));
  const [due, stuck] = await Promise.all([
    db.from('autopay_charges').select('*').eq('status', 'scheduled').lte('next_attempt_at', now()).order('next_attempt_at').limit(40),
    db.from('autopay_charges').select('*').eq('status', 'processing').lte('claimed_at', new Date(Date.now() - STALE_MS).toISOString()).limit(20),
  ]);
  for (const c of [...((stuck.data ?? []) as Charge[]), ...((due.data ?? []) as Charge[])]) {
    try {
      const r = c.status === 'processing' ? await settle(db, stripe, c) : await attempt(db, stripe, c);
      out[r]++;
    } catch (e) {
      // Left as it is: a later run settles it.
      console.error('[autopay] run failed on', c.id, e instanceof Error ? e.message : e);
      out.other++;
    }
  }
  return out;
}

type Outcome = 'paid' | 'declined' | 'other';

async function attempt(db: SupabaseClient, stripe: Stripe, c: Charge): Promise<Outcome> {
  // Claim it: only one run gets this try.
  const { data: got } = await db.from('autopay_charges').update({ status: 'processing', attempts: c.attempts + 1, claimed_at: now(), updated_at: now() })
    .eq('id', c.id).eq('status', 'scheduled').eq('attempts', c.attempts).select('*');
  const mine = (got?.[0] ?? null) as Charge | null;
  if (!mine) return 'other';

  // Everything is read again after the claim. Nothing has gone to Stripe yet, so any "no" here is safe to undo.
  const release = async (patch: Record<string, unknown>) => { await db.from('autopay_charges').update({ claimed_at: null, updated_at: now(), ...patch }).eq('id', c.id).eq('status', 'processing'); return 'other' as const; };
  const cancel = async (tell?: string) => {
    const r = await release({ status: 'cancelled', next_attempt_at: null, attempts: c.attempts });
    if (tell && inv) {
      const who = await clientName(db, c.client_id);
      await tellLauren(`Invoice ${inv.invoice_number} wasn’t charged automatically`, `${who}’s invoice ${inv.invoice_number} wasn’t charged because ${tell}. It’s still unpaid: remind them to pay it on their Billing page.\n\n${SITE_URL}/admin/invoices/${inv.id}`);
    }
    return r;
  };
  const later = (hours: number) => release({ status: 'scheduled', attempts: c.attempts, next_attempt_at: new Date(Date.now() + hours * 3_600_000).toISOString() });
  const [{ data: a, error: aErr }, { data: i, error: iErr }] = await Promise.all([
    db.from('autopay').select(WITH_SUB).eq('id', c.autopay_id).maybeSingle(),
    db.from('portal_invoices').select('*').eq('id', c.invoice_id).maybeSingle(),
  ]);
  if (aErr || iErr) return later(1);
  const row = a as unknown as Row | null;
  const inv = i as Invoice | null;
  const s = row?.portal_invoice_subscriptions;
  if (!row || !inv || !s || s.status === 'cancelled') return cancel();
  // 'offered' with a card = asked to agree to a new amount: this invoice is from before, and their old yes still covers it.
  if (row.status === 'off' || !row.stripe_customer_id || !row.stripe_payment_method_id) return cancel();
  if (s.status !== 'active') return cancel('its schedule is paused');
  if (Date.now() - Date.parse(c.created_at) > 35 * 86_400_000) return cancel('it’s more than a month old');
  const due = dueNow(inv);
  if (due.kind !== 'pay' || due.part !== 'full') return cancel();
  if (inv.contract_hold_id) return later(24);
  // Lauren may have changed the invoice: never more than they agreed to.
  if (due.cents < 50 || due.cents > (row.agreed_cents ?? 0)) return cancel('its amount is more than they agreed to');

  // A checkout page they have open for this same invoice is closed first, so it can't be paid twice.
  const open = await closeOpenCheckouts(stripe, inv);
  if (open === 'wait') return later(1);
  if (open === 'paid') return cancel('Stripe shows they paid it on the payment page, but it isn’t marked paid here (check Stripe)');

  const { data: ready } = await db.from('autopay_charges').update({ amount_cents: due.cents, stripe_customer_id: row.stripe_customer_id, stripe_payment_method_id: row.stripe_payment_method_id, updated_at: now() })
    .eq('id', c.id).eq('status', 'processing').eq('attempts', mine.attempts).select('*');
  if (!ready?.length) return 'other';
  return send(db, stripe, ready[0] as Charge, inv);
}

/** Closes checkout pages open for this invoice. 'paid' = one was completed over an hour ago, 'wait' = just now, or Stripe can't say. */
async function closeOpenCheckouts(stripe: Stripe, inv: Invoice): Promise<'clear' | 'wait' | 'paid'> {
  try {
    // Checkout pages last 24 hours; paying one can only have started in that time.
    for await (const x of stripe.checkout.sessions.list({ created: { gte: Math.floor(Date.now() / 1000) - 26 * 3600 }, limit: 100 })) {
      if (x.metadata?.invoiceId !== inv.id) continue;
      if (x.status === 'complete') return Date.now() / 1000 - x.created > 3600 ? 'paid' : 'wait';
      if (x.status === 'open') await stripe.checkout.sessions.expire(x.id);
    }
    return 'clear';
  } catch (e) {
    // Includes a page completed at this very moment, which can't be closed.
    console.error('[autopay] open checkouts not closed', (e as Error).message);
    return 'wait';
  }
}

/** A checkout finished for an invoice an automatic payment had already paid: say so, it needs a refund. */
export async function warnIfPaidTwice(db: SupabaseClient, invoiceId: string, session: Stripe.Checkout.Session): Promise<void> {
  const { data: inv } = await db.from('portal_invoices').select('client_id, invoice_number, stripe_checkout_session_id').eq('id', invoiceId).maybeSingle();
  if (!inv?.stripe_checkout_session_id?.startsWith('pi_') || session.payment_status !== 'paid') return;
  const who = await clientName(db, inv.client_id);
  await tellLauren(`Refund needed: invoice ${inv.invoice_number} was paid twice`,
    `${who} paid invoice ${inv.invoice_number} on the payment page just after their automatic payment went through. Refund one of them in Stripe.\n\n${SITE_URL}/admin/invoices/${invoiceId}`,
    `${who} paid invoice ${inv.invoice_number} twice. Refund one in Stripe.`);
}

/** One request to Stripe. The same try always sends the same key and the same figures. */
async function send(db: SupabaseClient, stripe: Stripe, c: Charge, inv: Invoice): Promise<Outcome> {
  try {
    const pi = await stripe.paymentIntents.create({
      amount: c.amount_cents, currency: 'usd', customer: c.stripe_customer_id!, payment_method: c.stripe_payment_method_id!, payment_method_types: ['card'],
      off_session: true, confirm: true,
      description: `Invoice ${inv.invoice_number}${inv.project_name ? ` — ${inv.project_name}` : ''} (automatic payment)`,
      metadata: { invoiceId: inv.id, clientId: c.client_id, autopayChargeId: c.id, attempt: String(c.attempts) },
    }, { idempotencyKey: `autopay-${c.id}-${c.attempts}` });
    return await record(db, c, inv, pi);
  } catch (e) {
    if (e instanceof Stripe.errors.StripeCardError) return declined(db, c, inv, e.decline_code || e.code || 'card_declined', e.payment_intent?.id ?? null);
    // The saved card or customer is gone at Stripe: nothing was charged.
    if (e instanceof Stripe.errors.StripeInvalidRequestError) { console.error('[autopay] refused by Stripe', c.id, e.message); return declined(db, c, inv, 'do_not_try_again', null); }
    // No answer: it may have gone through. Left "processing" for settle().
    console.error('[autopay] no answer from Stripe', c.id, e instanceof Error ? e.message : e);
    return 'other';
  }
}

/** A try nobody heard back about: ask Stripe. Only when Stripe has no such payment is it sent again, with the same key. */
async function settle(db: SupabaseClient, stripe: Stripe, c: Charge): Promise<Outcome> {
  const { data: got } = await db.from('autopay_charges').update({ claimed_at: now(), updated_at: now() }).eq('id', c.id).eq('status', 'processing').eq('claimed_at', c.claimed_at!).select('*');
  if (!got?.length) return 'other';
  const { data: i } = await db.from('portal_invoices').select('*').eq('id', c.invoice_id).maybeSingle();
  const inv = i as Invoice | null;
  if (!inv) return 'other';
  // Stopped before anything was sent (the card is written just before the request).
  if (!c.stripe_customer_id || !c.stripe_payment_method_id) {
    await db.from('autopay_charges').update({ status: 'scheduled', attempts: Math.max(0, c.attempts - 1), claimed_at: null, updated_at: now() }).eq('id', c.id).eq('status', 'processing');
    return 'other';
  }
  const list = await stripe.paymentIntents.list({ customer: c.stripe_customer_id, created: { gte: Math.floor(Date.parse(c.created_at) / 1000) - 60 }, limit: 100 });
  const pi = list.data.find((p) => p.metadata?.autopayChargeId === c.id && p.metadata?.attempt === String(c.attempts));
  if (pi) return record(db, c, inv, pi);
  // Stripe has no record of it. If it's still wanted, the same request again; otherwise it stops here.
  const { data: a } = await db.from('autopay').select('status, stripe_payment_method_id').eq('id', c.autopay_id).maybeSingle();
  if (!a || a.status === 'off' || dueNow(inv).kind !== 'pay') {
    await db.from('autopay_charges').update({ status: 'cancelled', next_attempt_at: null, claimed_at: null, updated_at: now() }).eq('id', c.id).eq('status', 'processing');
    return 'other';
  }
  return send(db, stripe, c, inv);
}

async function record(db: SupabaseClient, c: Charge, inv: Invoice, pi: Stripe.PaymentIntent): Promise<Outcome> {
  if (pi.status === 'processing') return 'other';
  if (pi.status !== 'succeeded') return declined(db, c, inv, pi.last_payment_error?.decline_code || pi.last_payment_error?.code || (pi.status === 'requires_action' ? 'authentication_required' : 'card_declined'), pi.id);

  // The invoice first: if this is cut off, the charge is still "processing" and the next run comes back here.
  const { data: paid, error } = await db.from('portal_invoices').update({ status: 'paid', stripe_checkout_session_id: pi.id }).eq('id', inv.id).neq('status', 'paid').select('id');
  if (error) throw new Error(error.message);
  const { data: first } = await db.from('autopay_charges').update({ status: 'paid', stripe_payment_intent_id: pi.id, last_error: null, next_attempt_at: null, claimed_at: null, updated_at: now() })
    .eq('id', c.id).eq('status', 'processing').select('id');
  if (!first?.length) return 'paid';
  // Ours if this call marked it paid, or an earlier run did and was cut off before the receipt.
  const { data: now_ } = paid?.length ? { data: null } : await db.from('portal_invoices').select('stripe_checkout_session_id').eq('id', inv.id).maybeSingle();
  if (paid?.length || now_?.stripe_checkout_session_id === pi.id) {
    const r = await sendPaymentReceipt(db, inv.id, 'full', 'card');
    if (!r.ok) console.error('[receipt]', r.error);
    await projectChecklistFromInvoice(db, inv.id).catch(() => undefined);
  } else {
    // Someone marked it paid in the meantime: they may have paid twice.
    const who = await clientName(db, c.client_id);
    await tellLauren(`Check invoice ${inv.invoice_number}: it may have been paid twice`,
      `${who}’s automatic payment of ${usd(c.amount_cents)} for invoice ${inv.invoice_number} went through, but the invoice was already marked paid. If they paid another way too, refund this one in Stripe (payment ${pi.id}).\n\n${SITE_URL}/admin/invoices/${inv.id}`,
      `Check invoice ${inv.invoice_number} (${who}): it may have been paid twice.`);
  }
  return 'paid';
}

async function declined(db: SupabaseClient, c: Charge, inv: Invoice, code: string, intentId: string | null): Promise<Outcome> {
  const again = retryAt(c.attempts, code);
  const { data: first } = await db.from('autopay_charges').update({
    status: again ? 'scheduled' : 'failed', next_attempt_at: again?.toISOString() ?? null, last_error: code, claimed_at: null, stripe_customer_id: null, stripe_payment_method_id: null,
    ...(intentId ? { stripe_payment_intent_id: intentId } : {}), updated_at: now(),
  }).eq('id', c.id).eq('status', 'processing').select('id');
  if (!first?.length) return 'declined';
  const { data: a } = await db.from('autopay').select('card_brand, card_last4').eq('id', c.autopay_id).maybeSingle();
  const card = cardName((a ?? { card_brand: null, card_last4: null }) as Row);
  const on = again ? longDay(again.toISOString()) : null;
  const bank = code === 'authentication_required';
  await notifyPortalClient(db, c.client_id, {
    subject: `Your payment for invoice ${inv.invoice_number} didn’t go through`, eyebrow: 'Payment didn’t go through',
    headline: bank ? `Your bank wants you to approve the ${usd(c.amount_cents)} payment for invoice ${inv.invoice_number} yourself. You can pay it on your Billing page.`
      : `Your ${card} was declined for ${usd(c.amount_cents)} on invoice ${inv.invoice_number}. You can pay it now or change your card on your Billing page.`,
    detail: on ? `If you do nothing, I’ll try the card again on ${on}.` : bank ? undefined : 'I won’t try this card again.',
    ctaUrl: BILLING, ctaLabel: 'Pay or change card', sms: `Your ${usd(c.amount_cents)} payment for invoice ${inv.invoice_number} didn't go through. Pay it or change your card:`,
  });
  await activity(db, c.client_id, `Automatic payment of ${usd(c.amount_cents)} didn’t go through (invoice ${inv.invoice_number})`, '#e50586', inv.project_name);
  const who = await clientName(db, c.client_id);
  await tellLauren(`${who}’s automatic payment was declined`, `${usd(c.amount_cents)} for invoice ${inv.invoice_number} didn’t go through (${code.replace(/_/g, ' ')}). They’ve been emailed to pay it or change their card. ${on ? `It’s tried again on ${on}.` : 'It won’t be tried again by itself.'}\n\n${SITE_URL}/admin/invoices/${inv.id}`,
    `${who}'s automatic payment of ${usd(c.amount_cents)} (${inv.invoice_number}) was declined. ${on ? `Trying again ${on}.` : 'No more tries.'}`);
  return 'declined';
}

/** Is an automatic payment for this invoice with Stripe right now? (The Pay button waits.) */
export async function autopayInProgress(db: SupabaseClient, invoiceId: string): Promise<boolean> {
  const { data } = await db.from('autopay_charges').select('id').eq('invoice_id', invoiceId).eq('status', 'processing').limit(1);
  return !!data?.length;
}
