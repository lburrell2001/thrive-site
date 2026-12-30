// An accepted estimate (or a signed proposal's estimate) becomes an invoice in
// the client's portal, inside the project it's for (migration 051).
//
//   1. The client: the estimate's portal client; else its CRM contact (or one
//      made from the address it was sent to) gets a portal login.
//   2. The project: theirs with the estimate's name, else a new one filed
//      under the estimate's deal.
//   3. The invoice: the estimate's lines, due in 14 days — or, from a proposal
//      with a deposit, the deposit due now and the rest held until Lauren
//      opens it (migration 048).
//   4. The estimate is marked invoiced; the client is emailed (and texted if
//      they opted in) that the invoice is ready.
//
// Safe to call twice: an estimate with an invoice returns that invoice.

import { installmentsFrom, planOf, planProblem } from './paymentPlan';
import type { SupabaseClient } from '@supabase/supabase-js';
import { makePortalClient } from './portalClient';
import { nextInvoiceNumberFor } from './invoiceHelpers';
import { notifyPortalClient } from './clientNotify';
import { estimateTotal, formatLineMoney, hasChoices, hasRange, invoiceLines, isMonthly, isPhased, selectLines, type LineItem, type LineSelection } from './lineItems';
import { SITE_URL } from './seo';
import { projectChecklistFromEstimate } from './projectWork';
import { holdIdForEstimate } from './contractRepo';

type Result = { ok: true; invoiceId: string; portalId: string; created: boolean } | { ok: false; error: string };

const dallasToday = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Chicago' }).format(new Date());
function addDays(date: string, days: number): string {
  const d = new Date(`${date}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export async function invoiceForEstimate(
  db: SupabaseClient,
  estimateId: string,
  opts: { depositPercent?: number; notify?: boolean } = {},
): Promise<Result> {
  const { data: est } = await db.from('estimates').select('*').eq('id', estimateId).maybeSingle();
  if (!est) return { ok: false, error: 'Estimate not found' };
  if (est.invoice_id) {
    const { data: inv } = await db.from('portal_invoices').select('id, client_id').eq('id', est.invoice_id).maybeSingle();
    if (inv) return { ok: true, invoiceId: inv.id, portalId: inv.client_id, created: false };
  }
  // Tiers and extras (migration 061): only the chosen option, the shared lines and the ticked extras.
  const all = (est.line_items ?? []) as LineItem[];
  // Phases (migration 062) are never invoiced as a whole: Lauren makes an estimate per phase.
  if (isPhased(all)) return { ok: false, error: 'A phased estimate isn’t invoiced directly — make an estimate from its phases' };
  // Nor is a price range (migration 063): the final estimate settles the price.
  if (hasRange(selectLines(all, (est.selection ?? null) as LineSelection | null))) return { ok: false, error: 'A price range isn’t invoiced directly — make the final estimate from its low or high end' };
  // Asked to pay over time (082): the plan comes first (sendPlanInvoice in payOverTime.ts).
  if (est.pay_over_time_requested_at && !planOf(est.payment_plan)) return { ok: false, error: 'They asked to pay over time — set up their payment plan first (the estimate’s Finish step)' };
  const selection = (est.selection ?? null) as LineSelection | null;
  // Monthly services aren't on it (103): the invoice is the project's, and Lauren starts the monthly
  // billing when they begin. With nothing one-time, it's the first month.
  const lines = invoiceLines(hasChoices(all) ? selectLines(all, selection) : all);
  const total = hasChoices(all) || all.some(isMonthly) ? estimateTotal(all, selection) : est.total_cents;
  if (!lines.length || !(total > 0)) return { ok: false, error: 'The estimate has nothing to invoice' };

  // 1. Their portal login.
  let portalId: string | null = est.portal_client_id;
  if (!portalId) {
    let contactId: string | null = est.crm_contact_id;
    const email = (est.sent_to ?? '').trim().toLowerCase() || null;
    if (!contactId && email) {
      const { data: found } = await db.from('crm_contacts').select('id').ilike('email', email).limit(1).maybeSingle();
      contactId = found?.id ?? null;
      if (!contactId) {
        const { data: made, error } = await db.from('crm_contacts')
          .insert({ name: est.client_name || email, email, source: 'estimate' }).select('id').single();
        if (error) return { ok: false, error: error.message };
        contactId = made.id;
      }
    }
    if (!contactId) return { ok: false, error: 'The estimate has no client to invoice' };
    if (email) await db.from('crm_contacts').update({ email }).eq('id', contactId).is('email', null);
    const made = await makePortalClient(db, contactId);
    if (!made.ok) return made;
    portalId = made.portalId;
    await db.from('estimates').update({ portal_client_id: portalId }).eq('id', estimateId);
  }

  // 2. The project folder.
  const projectName = (est.title ?? '').trim() || `Estimate ${est.estimate_number}`;
  const { data: projects } = await db.from('portal_projects').select('id, name').eq('client_id', portalId);
  const project = (projects ?? []).find((p) => p.name.trim().toLowerCase() === projectName.toLowerCase());
  let projectId: string | null = project?.id ?? null;
  if (!project) {
    if (est.crm_deal_id) {
      const { data: pid, error } = await db.rpc('create_deal_project', { p_client: portalId, p_deal: est.crm_deal_id, p_name: projectName });
      if (error) return { ok: false, error: error.message };
      projectId = pid as string;
    } else {
      const { data: made, error } = await db.from('portal_projects').insert({ client_id: portalId, name: projectName, status: 'kickoff', progress: 0 }).select('id').single();
      if (error) return { ok: false, error: error.message };
      projectId = made.id;
    }
  }
  // The agreed lines become the project's checklist (migration 052).
  if (projectId) {
    try { await projectChecklistFromEstimate(db, estimateId, projectId); }
    catch (e) { console.error('[estimate invoice] checklist not made', e); }
  }

  // 3. The invoice.
  const today = dallasToday();
  // The deposit: a signed proposal's, else the estimate's own payment terms (migration 064).
  const pct = opts.depositPercent ?? Number(est.deposit_percent ?? 0);
  // Pay over time (migration 069) wins: payment 1 is the deposit, the rest come due on their dates.
  const planned = planOf(est.payment_plan);
  const plan = planned && !planProblem(planned, total) ? installmentsFrom(planned, today) : null;
  const deposit = plan ? plan[0].cents : pct > 0 && pct < 100 ? Math.round((total * pct) / 100) : 0;
  const invoiceNumber = await nextInvoiceNumberFor(db, portalId, 'INV');
  // Unsigned contract (078): the invoice waits on it — no Pay until it's signed.
  const holdId = await holdIdForEstimate(db, estimateId).catch(() => null);
  const { data: inv, error: invErr } = await db.from('portal_invoices').insert({
    client_id: portalId,
    invoice_number: invoiceNumber,
    project_name: project?.name ?? projectName,
    amount_cents: total,
    invoice_date: today,
    due_date: plan ? plan[plan.length - 1].due_date : addDays(today, 14),
    status: 'due',
    line_items: lines,
    notes: est.notes,
    totals_only: est.totals_only ?? false,
    ...(est.crm_deal_id ? { crm_deal_id: est.crm_deal_id } : {}),
    ...(holdId ? { contract_hold_id: holdId } : {}),
    ...(plan
      ? { deposit_cents: deposit, deposit_due_date: today, balance_open: true, installments: plan }
      : deposit > 0 ? { deposit_cents: deposit, deposit_due_date: today, balance_open: false } : {}),
  }).select('id').single();
  if (invErr) return { ok: false, error: invErr.message };

  await db.from('estimates').update({ invoice_id: inv.id, status: 'invoiced', updated_at: new Date().toISOString() }).eq('id', estimateId);

  const totalText = formatLineMoney(total);
  await db.from('portal_activity').insert({
    client_id: portalId,
    text: plan
      ? `Invoice ${invoiceNumber} ready — payment 1 of ${plan.length} (${formatLineMoney(deposit)}) due now, the rest on schedule (${formatLineMoney(total)} total)`
      : deposit
      ? `Invoice ${invoiceNumber} ready — ${formatLineMoney(deposit)} deposit due now (${totalText} total)`
      : `Invoice ${invoiceNumber} ready — ${totalText} due`,
    dot_color: '#1e3add',
    project_name: project?.name ?? projectName,
  });

  // 4. Tell them.
  if (opts.notify !== false) {
    const signFirst = holdId ? ' First, sign the agreement we emailed you; Pay unlocks as soon as it’s signed.' : '';
    const schedule = plan?.map((p, i) => `Payment ${i + 1}: ${formatLineMoney(p.cents)} due ${new Date(`${p.due_date}T12:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}`) ?? [];
    await notifyPortalClient(db, portalId, plan
      ? {
          subject: `Invoice ${invoiceNumber} — payment 1 of ${plan.length}: ${formatLineMoney(deposit)}`,
          headline: `Thank you! Your invoice is ready in your portal. You’re paying over time: ${formatLineMoney(deposit)} now gets us started, and each of the other payments shows up in your portal when it’s due.${signFirst}`,
          detail: [`Project: ${projectName}`, ...schedule, `Total: ${totalText}`].join('\n'),
          ctaUrl: `${SITE_URL}/portal/invoices`, ctaLabel: 'Pay payment 1',
          sms: `thank you! Invoice ${invoiceNumber} is ready: payment 1 of ${plan.length} (${formatLineMoney(deposit)}) to get started. Pay here:`,
        }
      : deposit
      ? {
          subject: `Invoice ${invoiceNumber} — ${formatLineMoney(deposit)} deposit to get started`,
          headline: `Thank you! Your invoice is ready in your portal. The ${formatLineMoney(deposit)} deposit gets us started; the rest is due later.${signFirst}`,
          detail: [`Project: ${projectName}`, `Deposit: ${formatLineMoney(deposit)}`, `Total: ${totalText}`].join('\n'),
          ctaUrl: `${SITE_URL}/portal/invoices`, ctaLabel: 'Pay the deposit',
          sms: `thank you! Invoice ${invoiceNumber} is ready: ${formatLineMoney(deposit)} deposit to get started. Pay here:`,
        }
      : {
          subject: `Invoice ${invoiceNumber} — ${totalText}`,
          headline: `Thank you! Your invoice is ready in your portal.${signFirst}`,
          detail: [`Project: ${projectName}`, `Amount: ${totalText}`].join('\n'),
          ctaUrl: `${SITE_URL}/portal/invoices`, ctaLabel: 'View invoice',
          sms: `thank you! Invoice ${invoiceNumber} (${totalText}) is ready. View and pay:`,
        });
  }
  return { ok: true, invoiceId: inv.id, portalId, created: true };
}
