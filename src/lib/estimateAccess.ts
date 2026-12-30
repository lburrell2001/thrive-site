// The client's view of an estimate: /e/<id>?t=<access_token> (migration 051).
// The token is compared in constant time; a wrong one is "not found".

import 'server-only';
import { timingSafeEqual } from 'node:crypto';
import { proposalServiceClient } from './proposalAccess';
import type { LineItem, LineSelection } from './lineItems';

export type ClientEstimate = {
  id: string; estimate_number: string; title: string; client_name: string; line_items: LineItem[]; notes: string | null;
  total_cents: number; issue_date: string; valid_until: string | null; status: string; totals_only: boolean | null;
  accepted_at: string | null; accepted_by: string | null; invoice_id: string | null; access_token: string;
  /** Declined on its page with a reason (migration 058). */
  declined_at?: string | null; decline_reason?: string | null;
  /** The client's choice of tier and extras (migration 061). */
  selection?: LineSelection | null;
  /** Partner pricing (079): show "Standard · Partner" on partner lines. */
  partner_show_standard?: boolean | null;
  /** A deposit to start, as a percent (migration 064). */
  deposit_percent?: number | null;
  /** Pay over time (migration 069): [{ cents, days }]. */
  payment_plan?: unknown;
  /** Pay over time on request (migration 082): offered, and when they asked. */
  offer_pay_over_time?: boolean | null;
  pay_over_time_requested_at?: string | null;
};

const same = (a: string, b: string) => {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
};

export async function loadClientEstimate(id: string, token: string | undefined): Promise<ClientEstimate | null> {
  if (!token || !/^[0-9a-f-]{36}$/i.test(id)) return null;
  const cols = 'id, estimate_number, title, client_name, line_items, notes, total_cents, issue_date, valid_until, status, totals_only, accepted_at, accepted_by, invoice_id, access_token';
  const db = proposalServiceClient();
  let { data, error } = await db.from('estimates').select(`${cols}, declined_at, decline_reason, selection, deposit_percent, payment_plan`).eq('id', id).maybeSingle();
  // Before migration 069 / 064 / 061 / 058.
  if (error) ({ data, error } = await db.from('estimates').select(`${cols}, declined_at, decline_reason, selection, deposit_percent`).eq('id', id).maybeSingle());
  if (error) ({ data, error } = await db.from('estimates').select(`${cols}, declined_at, decline_reason, selection`).eq('id', id).maybeSingle());
  if (error) ({ data, error } = await db.from('estimates').select(`${cols}, declined_at, decline_reason`).eq('id', id).maybeSingle());
  if (error) ({ data } = await db.from('estimates').select(cols).eq('id', id).maybeSingle());
  if (!data?.access_token || !same(data.access_token, token)) return null;
  // Partner pricing (079): whether to show "Standard · Partner" on partner lines.
  const flag = await db.from('estimates').select('partner_show_standard').eq('id', id).maybeSingle();
  if (!flag.error && flag.data) (data as Record<string, unknown>).partner_show_standard = flag.data.partner_show_standard;
  // Pay over time on request (082).
  const pot = await db.from('estimates').select('offer_pay_over_time, pay_over_time_requested_at').eq('id', id).maybeSingle();
  if (!pot.error && pot.data) Object.assign(data as Record<string, unknown>, pot.data);
  return data as ClientEstimate;
}

import { clientRows, hasChoices, rangeText, rangeTotals, splitTotals, tierTotal, tiersOf } from './lineItems';
import type { InvoiceForPDF } from './invoicePDF';
import { offersPayOverTime } from './paymentPlan';

/**
 * What the client may see of an estimate: the rows its PDF prints (category
 * subtotals when it's totals-only), collapsed here so the page never carries
 * a price the estimate hides. Used by the estimate page and a proposal page.
 */
export function estimateForClientPdf(est: Pick<ClientEstimate, 'estimate_number' | 'title' | 'line_items' | 'notes' | 'total_cents' | 'issue_date' | 'valid_until' | 'totals_only'> & { selection?: ClientEstimate['selection']; deposit_percent?: number | null; payment_plan?: unknown; partner_show_standard?: boolean | null; offer_pay_over_time?: boolean | null }): InvoiceForPDF {
  const rows = clientRows(est.line_items, !!est.totals_only);
  const tiers = tiersOf(est.line_items);
  return {
    kind: 'estimate',
    invoice_number: est.estimate_number,
    project_name: est.title,
    amount_cents: est.total_cents,
    invoice_date: est.issue_date,
    due_date: est.valid_until ?? '',
    status: 'sent',
    notes: est.notes,
    totals_only: false,
    line_items: rows.map((r) => ({
      name: r.name,
      description: r.monthly && !r.oneTime ? `${r.description} /mo`.trim() : r.description,
      hours: r.hours,
      rate_cents: null,
      amount_cents: r.oneTime + r.monthly,
      ...(r.percent_off ? { percent_off: r.percent_off } : {}),
      ...(r.tier ? { tier: r.tier } : {}),
      ...(r.optional ? { optional: true, source: r.source } : {}),
      ...(r.range ? { range: r.range } : {}),
      // Partner pricing (079): the two prices travel, so the page and PDF can show "Standard · Partner".
      ...(r.reference ? (() => { const src = est.line_items[r.source ?? -1] ?? est.line_items.find((l) => l.name === r.name); return src ? { standard_cents: src.standard_cents, partner_cents: src.partner_cents } : {}; })() : {}),
      ...(r.phase ? { phase: r.phase, ...(r.phase_terms ? { phase_terms: r.phase_terms } : {}), ...(r.phase_timeline ? { phase_timeline: r.phase_timeline } : {}) } : {}),
    })),
    // Worked out from the full lines here, since the rows may be collapsed.
    options: tiers.length ? tiers.map((tier) => {
      // A price range (migration 063) shows as "$4,000 – $7,500".
      const ends = rangeTotals(est.line_items, { tier, optional: [] });
      return { tier, total_cents: tierTotal(est.line_items, tier), split: ends.low, label: rangeText(ends.low, ends.high) };
    }) : null,
    // Project and monthly apart, for the current choice (103).
    split: hasChoices(est.line_items) ? splitTotals(est.line_items, est.selection) : null,
    selection: est.selection ?? null,
    show_standard: est.partner_show_standard !== false,
    deposit_percent: est.deposit_percent ?? null,
    payment_plan: est.payment_plan ?? null,
    pay_over_time: offersPayOverTime({ offer_pay_over_time: est.offer_pay_over_time, payment_plan: est.payment_plan, line_items: est.line_items }),
  };
}
