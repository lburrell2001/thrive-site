// Sending an estimate: a short email in the Thrive layout, from her Outlook when
// it's connected, with a button to the estimate's own page (/e/<id>?t=…,
// migration 051) where the client can export the PDF or accept it. The PDF
// (made in the browser, exactly what Lauren sees) is attached too. Marks a
// draft estimate Sent, remembers who it went to, and logs it on the timeline.
// Used by Send (POST /api/estimates/[id]/send) and scheduled sends.

import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import { z } from 'zod';
import { crmContact, deliver, portalContact, type Contact } from './clientNotify';
import { choiceTotal } from './estimateChoice';
import { formatLineMoney, isMonthly, type LineItem, type LineSelection } from './lineItems';
import { isPartnerEstimate, optionPrices } from './partnerEstimate';
import { SITE_URL } from './seo';

type EstimateRow = {
  id: string; estimate_number: string; title: string; client_name: string; total_cents: number;
  valid_until: string | null; status: string; portal_client_id: string | null; crm_contact_id: string | null;
  access_token?: string | null; crm_deal_id?: string | null; line_items?: LineItem[] | null;
};

export async function estimateRecipient(db: SupabaseClient, est: EstimateRow): Promise<{ contact: Contact | null; contactId: string | null }> {
  if (est.portal_client_id) {
    const { data: c } = await db.from('crm_contacts').select('id').eq('portal_client_id', est.portal_client_id).maybeSingle();
    return { contact: await portalContact(db, est.portal_client_id), contactId: c?.id ?? null };
  }
  if (est.crm_contact_id) return { contact: await crmContact(db, est.crm_contact_id), contactId: est.crm_contact_id };
  return { contact: null, contactId: null };
}

export async function loadEstimate(db: SupabaseClient, id: string) {
  const { data } = await db.from('estimates')
    .select('*')
    .eq('id', id).maybeSingle();
  return data as EstimateRow | null;
}

export async function sendEstimateEmail(
  db: SupabaseClient, id: string, input: { email: string; note?: string; pdf: string },
): Promise<{ ok: true; to: string } | { ok: false; error: string; status?: number }> {
  const parsed = { data: input };
  const est = await loadEstimate(db, id);
  if (!est) return { ok: false, error: 'Estimate not found', status: 404 };

  const { contact: found, contactId } = await estimateRecipient(db, est);
  const name = found?.name || est.client_name || '';
  const contact: Contact = {
    ...(found ?? { portalClientId: null, proposalClientId: null, phone: null, smsOptIn: false, smsSource: null }),
    name,
    firstName: name.trim().split(/\s+/)[0] || 'there',
    email: parsed.data.email,
  };

  // "$950 + $150/month": monthly services beside the project total (103).
  const total = estimateLabel(est);
  // Its proposal was amended (migration 068): say it's updated, with what it was.
  const was = await amendedFrom(db, id, est.total_cents);
  const until = est.valid_until
    ? new Date(`${est.valid_until}T12:00:00Z`).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' })
    : null;
  // Options: each one's price, not just the first one's total.
  const options = optionPrices(est.line_items ?? []);
  const priceLines = options ? options.map((o) => `${o.tier}: ${o.price}`) : [was ? `Total: ${total} (was ${was})` : `Total: ${total}`];
  const hasExtras = (est.line_items ?? []).some((l) => l.optional);
  const link = est.access_token ? `${SITE_URL}/e/${est.id}?t=${est.access_token}` : '';

  // A subcontract job: partner pricing for their own proposal, accepted later.
  if (await isPartnerEstimate(db, est)) {
    const report = await deliver(db, contact, {
      subject: `${was ? 'Updated partner pricing' : 'Partner pricing'} ${est.estimate_number}${est.title ? ` — ${est.title}` : ''}`,
      eyebrow: was ? 'Updated partner pricing' : 'Partner pricing',
      headline: `Here’s my ${was ? 'updated ' : ''}pricing${est.title ? ` for ${est.title}` : ''} to use in your proposal. The full breakdown${options ? ', with every option side by side,' : ''} is attached as a PDF. There’s nothing to accept yet: once your client decides, open the link below and accept ${options ? 'the option they picked (and any add-ons)' : 'it'}, and I’ll send our subcontractor agreement and get started.`,
      detail: [
        est.title && `Project: ${est.title}`, `Estimate: ${est.estimate_number}`,
        ...priceLines,
        hasExtras && 'Optional add-ons are priced in the PDF.',
        until && `Prices held until: ${until}`,
      ].filter(Boolean).join('\n'),
      note: parsed.data.note?.trim() || null,
      ctaUrl: link,
      ctaLabel: link ? 'View the pricing' : '',
      sms: null,
    }, { email: true, sms: false }, {
      fromInbox: true,
      attachments: [{ filename: `Thrive-Pricing-${est.estimate_number}.pdf`, content: parsed.data.pdf, contentType: 'application/pdf' }],
    });
    if (report.email.status !== 'sent') return { ok: false, error: report.email.error ?? 'The email did not send' };
    await markSent(db, est, id, parsed.data.email, contactId, `Sent partner pricing ${est.estimate_number}${est.title ? ` (${est.title})` : ''}: ${options ? options.map((o) => `${o.tier} ${o.price}`).join(' · ') : total}`);
    return { ok: true, to: input.email };
  }

  const report = await deliver(db, contact, {
    subject: `${was ? 'Your updated estimate' : 'Estimate'} ${est.estimate_number}${est.title ? ` — ${est.title}` : ''}`,
    eyebrow: was ? 'Your updated estimate' : 'Your estimate',
    headline: was
      ? `I’ve updated your estimate${est.title ? ` for ${est.title}` : ''}: ${total} (it was ${was}). Open it to look it over — at the bottom you can save it as a PDF or accept it, and your invoice will be ready in your portal straight away.`
      : est.access_token
      ? `Here’s your estimate${est.title ? ` for ${est.title}` : ''}${options ? `, with ${options.length} options to choose from` : `: ${total}`}. Open it to look it over — at the bottom you can save it as a PDF or ${options ? 'choose an option and accept it' : 'accept it'}, and your invoice will be ready in your portal straight away.`
      : `Here’s your estimate${est.title ? ` for ${est.title}` : ''}: ${total}. The full estimate is attached as a PDF.`,
    detail: [est.title && `Project: ${est.title}`, `Estimate: ${est.estimate_number}`, ...priceLines, until && `Good until: ${until}`].filter(Boolean).join('\n'),
    note: parsed.data.note?.trim() || null,
    ctaUrl: est.access_token ? `${SITE_URL}/e/${est.id}?t=${est.access_token}` : '',
    ctaLabel: est.access_token ? 'View & accept your estimate' : '',
    sms: null,
  }, { email: true, sms: false }, {
    fromInbox: true,
    attachments: [{ filename: `Estimate-${est.estimate_number}.pdf`, content: parsed.data.pdf, contentType: 'application/pdf' }],
  });
  if (report.email.status !== 'sent') return { ok: false, error: report.email.error ?? 'The email did not send' };
  await markSent(db, est, id, parsed.data.email, contactId,
    `Sent ${was ? 'the updated ' : ''}estimate ${est.estimate_number}${est.title ? ` (${est.title})` : ''}: ${options ? options.map((o) => `${o.tier} ${o.price}`).join(' · ') : `${was ? `was ${was}, now ` : ''}${total}`}`);
  return { ok: true, to: input.email };
}

/** Marks a draft Sent, remembers who it went to, logs it on their timeline. */
async function markSent(db: SupabaseClient, est: EstimateRow, id: string, email: string, contactId: string | null, body: string) {
  await db.from('estimates').update({
    ...(est.status === 'draft' ? { status: 'sent' } : {}),
    sent_to: email.toLowerCase(),
    updated_at: new Date().toISOString(),
  }).eq('id', id);
  if (contactId) {
    await db.from('crm_activities').insert({
      contact_id: contactId, kind: 'email', body,
      metadata: { estimate_id: id, to: email },
      ...(est.crm_deal_id ? { deal_id: est.crm_deal_id } : {}),
    });
  }
}

/** An estimate's total as the client reads it, monthly services beside the project's. */
export function estimateLabel(est: Pick<EstimateRow, 'line_items' | 'total_cents'> & { selection?: unknown }): string {
  const lines = (est.line_items ?? []) as LineItem[];
  return lines.some(isMonthly) ? choiceTotal(lines, est.selection as Partial<LineSelection> | null).label : formatLineMoney(est.total_cents);
}

export const estimateSendSchema = z.object({
  email: z.string().trim().email('Enter their email address'),
  note: z.string().max(2000).optional(),
  /** The PDF as base64, under ~3 MB. */
  pdf: z.string().min(100).max(4_000_000),
});

/** The total it had before its proposal was amended, when that's different (migration 068). */
export async function amendedFrom(db: SupabaseClient, estimateId: string, nowCents: number): Promise<string | null> {
  const { data: p, error } = await db.from('proposals').select('id, revision').eq('estimate_id', estimateId).maybeSingle();
  if (error || !p || !(p.revision > 1)) return null;
  const { data: v } = await db.from('proposal_versions').select('total_cents, estimate')
    .eq('proposal_id', p.id).order('revision', { ascending: false }).limit(1).maybeSingle();
  if (!v) return null;
  const before = (v.estimate as { total_cents?: number } | null)?.total_cents ?? v.total_cents;
  return before !== nowCents ? formatLineMoney(before) : null;
}

/**
 * Texted from Lauren's Google Voice (no API: the browser copies the message
 * and opens Voice). Marks a draft Sent and logs the text on their timeline,
 * like a text logged from the contact panel.
 */
export async function logEstimateText(
  db: SupabaseClient, id: string, input: { phone: string; message: string },
): Promise<{ ok: true } | { ok: false; error: string; status?: number }> {
  const est = await loadEstimate(db, id);
  if (!est) return { ok: false, error: 'Estimate not found', status: 404 };
  const { contactId } = await estimateRecipient(db, est);
  await db.from('estimates').update({
    ...(est.status === 'draft' ? { status: 'sent' } : {}),
    updated_at: new Date().toISOString(),
  }).eq('id', id);
  if (contactId) {
    const { error } = await db.from('crm_activities').insert({
      contact_id: contactId, kind: 'text', body: input.message,
      metadata: { direction: 'sent', phone: input.phone, estimate_id: id },
      ...(est.crm_deal_id ? { deal_id: est.crm_deal_id } : {}),
    });
    if (error) return { ok: false, error: error.message };
  }
  return { ok: true };
}

export const estimateTextSchema = z.object({
  phone: z.string().trim().min(7, 'Enter their mobile number').max(40),
  message: z.string().trim().min(1, 'Write the message').max(1600),
});
