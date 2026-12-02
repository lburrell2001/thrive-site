// Pay over time on request (migration 082). An estimate (or a proposal's
// estimate) can offer "Pay over time" with no plan set up front. Accepting on
// /e or approving on /p asks: Pay now (the estimate's own terms) or Pay over
// time. Pay over time records the request (pay_over_time_requested_at), sends
// the agreement as usual (afterAccept), makes no invoice and tells Lauren.
// She sets up the plan in the estimate's Finish step, which saves it as the
// estimate's payment_plan (069) and sends the invoice (sendPlanInvoice).

import type { SupabaseClient } from '@supabase/supabase-js';
import { z } from 'zod';
import { selectLines, splitTotals, formatLineMoney, type LineItem, type LineSelection } from './lineItems';
import { offersPayOverTime, planOf, planProblem, type PlanPayment } from './paymentPlan';
import { existingPortalFor, setUpFromEstimate } from './acceptedPortal';
import { invoiceForEstimate } from './estimateInvoice';
import { tellLauren } from './agencyNotify';
import { SITE_URL } from './seo';

/** How the client chose to pay, sent with the accept / approve. */
export const paymentChoiceSchema = z.enum(['now', 'over_time']);
export type PaymentChoice = z.infer<typeof paymentChoiceSchema>;

/** Re-exported: pure, in paymentPlan.ts so the builder can use it. */
export { offersPayOverTime };

/** Read the switch and the request (null before migration 082). */
export async function payOverTimeState(db: SupabaseClient, estimateId: string): Promise<{ offered: boolean; requestedAt: string | null } | null> {
  const { data, error } = await db.from('estimates').select('offer_pay_over_time, pay_over_time_requested_at').eq('id', estimateId).maybeSingle();
  if (error || !data) return null;
  return { offered: !!data.offer_pay_over_time, requestedAt: data.pay_over_time_requested_at ?? null };
}

/** Record that they chose to pay over time (once). */
export async function recordPayOverTimeRequest(db: SupabaseClient, estimateId: string, at = new Date().toISOString()) {
  return db.from('estimates').update({ pay_over_time_requested_at: at }).eq('id', estimateId).is('pay_over_time_requested_at', null);
}

/** Waiting on Lauren: asked to pay over time, no plan saved, nothing invoiced. */
export const planPending = (e: { pay_over_time_requested_at?: string | null; payment_plan?: unknown; invoice_id?: string | null }) =>
  !!e.pay_over_time_requested_at && !e.invoice_id && !planOf(e.payment_plan);

/** Text + email Lauren: set up their plan. */
export async function tellPayOverTimeRequested(o: { who: string; estimateId: string; estimateNumber: string; title: string | null; totalCents: number; tier?: string | null; viaProposal?: boolean }) {
  const what = `${o.viaProposal ? 'the proposal' : `estimate ${o.estimateNumber}`}${o.title ? ` (${o.title})` : ''}`;
  const url = `${SITE_URL}/admin/invoices?estimate=${o.estimateId}`;
  const total = formatLineMoney(o.totalCents);
  await tellLauren(
    `Pay over time: ${o.who} — ${total}`,
    `${o.who} ${o.viaProposal ? 'approved' : 'accepted'} ${what}${o.tier ? ` (${o.tier})` : ''} for ${total} and chose to pay over time.\n\nNothing has been invoiced yet. Set up their payment plan (the payments and when each is due) and send the invoice from the estimate's Finish step:\n${url}`,
    `Pay over time: ${o.who} ${o.viaProposal ? 'approved' : 'accepted'} ${what} — ${total}. Set up their payment plan: ${url}`,
  );
}

export type PlanWaiting = {
  estimate_id: string; estimate_number: string; title: string | null; client_name: string | null;
  total_cents: number; requested_at: string; accepted_by: string | null; contact_id: string | null;
};

/** Home: everyone who asked to pay over time and is waiting on their plan. */
export async function planWaiting(db: SupabaseClient): Promise<PlanWaiting[]> {
  const { data, error } = await db.from('estimates')
    .select('id, estimate_number, title, client_name, total_cents, pay_over_time_requested_at, accepted_by, crm_contact_id, payment_plan, invoice_id, status')
    .not('pay_over_time_requested_at', 'is', null).is('invoice_id', null).neq('status', 'declined')
    .order('pay_over_time_requested_at', { ascending: false }).limit(50);
  if (error || !data) return [];
  return data.filter((e) => !planOf(e.payment_plan)).map((e) => ({
    estimate_id: e.id, estimate_number: e.estimate_number, title: e.title, client_name: e.client_name,
    total_cents: e.total_cents, requested_at: e.pay_over_time_requested_at, accepted_by: e.accepted_by, contact_id: e.crm_contact_id,
  }));
}

/**
 * Lauren's plan: saved on the estimate, then the invoice — straight into their
 * portal (emailed with the schedule), or, with no portal yet, the login, the
 * project and the invoice with the "your portal is ready" email.
 */
export async function sendPlanInvoice(db: SupabaseClient, estimateId: string, plan: PlanPayment[]) {
  const { data: est } = await db.from('estimates')
    .select('id, accepted_at, invoice_id, total_cents, line_items, selection, portal_client_id, crm_contact_id, sent_to, status')
    .eq('id', estimateId).maybeSingle();
  if (!est) return { ok: false as const, error: 'Estimate not found' };
  if (!est.accepted_at) return { ok: false as const, error: 'This estimate hasn’t been accepted yet' };
  if (est.invoice_id) return { ok: false as const, error: 'This estimate has already been invoiced' };
  if (est.status === 'declined') return { ok: false as const, error: 'This estimate was declined' };
  const lines = selectLines((est.line_items ?? []) as LineItem[], (est.selection ?? null) as LineSelection | null);
  if (splitTotals(lines).monthly) return { ok: false as const, error: 'A payment plan needs one fixed total (no monthly lines)' };
  const problem = planProblem(plan, est.total_cents);
  if (problem) return { ok: false as const, error: problem };

  const { error: saveErr } = await db.from('estimates').update({ payment_plan: plan, deposit_percent: null, updated_at: new Date().toISOString() }).eq('id', estimateId);
  if (saveErr) return { ok: false as const, error: saveErr.message };

  const portal = await existingPortalFor(db, est);
  if (portal) {
    const inv = await invoiceForEstimate(db, estimateId);
    return inv.ok ? { ok: true as const, invoiceId: inv.invoiceId, newPortal: false } : { ok: false as const, error: inv.error };
  }
  const made = await setUpFromEstimate(db, estimateId);
  return made.ok ? { ok: true as const, invoiceId: made.invoiceId, newPortal: true, inviteError: made.inviteError } : { ok: false as const, error: made.error };
}
