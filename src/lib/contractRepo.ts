// Contracts (migration 078): made, sent, signed and listed. Server only.
//
// One master agreement per client and kind: the first accepted estimate sends
// it (its own email, signed on that estimate's /e page); later estimates reuse
// it — signed already, nothing happens; still unsigned, their invoices wait on
// it too. A subcontract deal (076) gets the subcontractor version. Reads fail
// soft before 078: no template → no contract and nothing is held.

import { createHash } from 'crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import { crmContact, deliver, type ClientMessage, type Contact } from './clientNotify';
import { tellLauren } from './agencyNotify';
import { SITE_URL } from './seo';
import { fillContract, longDay, type ContractKind, type ContractStatus, type TemplateKind } from './contracts';

export type ContractRow = {
  id: string; kind: ContractKind; crm_contact_id: string | null; portal_client_id: string | null;
  estimate_id: string | null; crm_deal_id: string | null; client_name: string | null; email: string | null;
  title: string; body: string; template_version: number; status: ContractStatus;
  sent_at: string; signed_at: string | null; signed_name: string | null; signed_ip: string | null;
  signature_hash: string | null; created_at: string;
};

export type Template = { kind: TemplateKind; title: string; body: string; version: number; updated_at: string };

type EstimateRef = {
  id: string; estimate_number: string; title: string | null; client_name: string | null;
  crm_contact_id: string | null; portal_client_id: string | null; sent_to: string | null; crm_deal_id: string | null;
  access_token: string;
};
const EST_COLS = 'id, estimate_number, title, client_name, crm_contact_id, portal_client_id, sent_to, crm_deal_id, access_token';

type Recipient = { contactId: string | null; portalId: string | null; name: string; company: string | null; email: string | null };

export function signatureHash(body: string, name: string, signedAt: string): string {
  return createHash('sha256').update(`${body}\n--\n${name}\n${signedAt}`).digest('hex');
}

async function recipientFor(db: SupabaseClient, est: EstimateRef): Promise<Recipient> {
  type C = { id: string; name: string | null; company: string | null; email: string | null; portal_client_id: string | null };
  let c: C | null = null;
  const cols = 'id, name, company, email, portal_client_id';
  if (est.crm_contact_id) c = (await db.from('crm_contacts').select(cols).eq('id', est.crm_contact_id).maybeSingle()).data as C | null;
  if (!c && est.portal_client_id) c = (await db.from('crm_contacts').select(cols).eq('portal_client_id', est.portal_client_id).limit(1).maybeSingle()).data as C | null;
  const sentTo = (est.sent_to ?? '').trim().toLowerCase() || null;
  if (!c && sentTo) c = (await db.from('crm_contacts').select(cols).ilike('email', sentTo).limit(1).maybeSingle()).data as C | null;
  return {
    contactId: c?.id ?? null,
    portalId: c?.portal_client_id ?? est.portal_client_id ?? null,
    name: c?.name || est.client_name || sentTo || 'Client',
    company: c?.company ?? null,
    email: (c?.email ?? sentTo)?.toLowerCase() ?? null,
  };
}

async function kindFor(db: SupabaseClient, est: EstimateRef): Promise<{ kind: ContractKind; endClient: string | null }> {
  if (!est.crm_deal_id) return { kind: 'client', endClient: null };
  const { data, error } = await db.from('subcontract_jobs').select('end_client').eq('deal_id', est.crm_deal_id).maybeSingle();
  return !error && data ? { kind: 'subcontract', endClient: (data.end_client as string | null) ?? null } : { kind: 'client', endClient: null };
}

/** The recipient's contracts of a kind (matched on contact, else email), newest first. */
async function contractsOf(db: SupabaseClient, r: Pick<Recipient, 'contactId' | 'email'>, kind?: ContractKind): Promise<ContractRow[]> {
  if (!r.contactId && !r.email) return [];
  let q = db.from('contracts').select('*').neq('status', 'void');
  if (kind) q = q.eq('kind', kind);
  q = r.contactId ? q.eq('crm_contact_id', r.contactId) : q.ilike('email', r.email!);
  const { data, error } = await q.order('created_at', { ascending: false });
  return error ? [] : (data ?? []) as ContractRow[];
}

async function loadEstimate(db: SupabaseClient, id: string): Promise<EstimateRef | null> {
  const { data } = await db.from('estimates').select(EST_COLS).eq('id', id).maybeSingle();
  return (data as EstimateRef | null) ?? null;
}

export async function getTemplates(db: SupabaseClient): Promise<Template[]> {
  const { data, error } = await db.from('contract_templates').select('*').order('kind');
  return error ? [] : (data ?? []) as Template[];
}

/**
 * An estimate was accepted: the contract it needs. Signed already → that one.
 * Waiting → that one (not resent). None → made from the template and emailed.
 */
export async function contractForAcceptedEstimate(db: SupabaseClient, estimateId: string): Promise<ContractRow | null> {
  const est = await loadEstimate(db, estimateId);
  if (!est) return null;
  const r = await recipientFor(db, est);
  const { kind, endClient } = await kindFor(db, est);
  const existing = await contractsOf(db, r, kind);
  const signed = existing.find((c) => c.status === 'signed');
  if (signed) return signed;
  const waiting = existing.find((c) => c.status === 'sent');
  if (waiting) return waiting;
  return createContract(db, est, r, kind, endClient);
}

async function createContract(db: SupabaseClient, est: EstimateRef, r: Recipient, kind: ContractKind, endClient: string | null): Promise<ContractRow | null> {
  const { data: tpl, error: tplErr } = await db.from('contract_templates').select('*').eq('kind', kind).maybeSingle();
  if (tplErr || !tpl) return null; // before 078
  const now = new Date().toISOString();
  const body = fillContract(tpl.body as string, {
    client: r.company || r.name, name: r.name, date: longDay(now),
    estimate_number: est.estimate_number, project: (est.title ?? '').trim() || est.estimate_number,
    end_client: endClient ?? '', end_client_for: endClient ? ` for ${endClient}` : '',
  });
  const { data, error } = await db.from('contracts').insert({
    kind, crm_contact_id: r.contactId, portal_client_id: r.portalId, estimate_id: est.id, crm_deal_id: est.crm_deal_id,
    client_name: r.company ? `${r.name} · ${r.company}` : r.name, email: r.email,
    title: tpl.title, body, template_version: tpl.version, status: 'sent', sent_at: now,
  }).select('*').single();
  if (error) { console.error('[contracts] not created', error.message); return null; }
  const row = data as ContractRow;
  await sendContractEmail(db, row).catch((e) => console.error('[contracts] email failed', e));
  return row;
}

/** Where it's signed: the estimate page that sent it. */
export async function signUrl(db: SupabaseClient, c: Pick<ContractRow, 'estimate_id'>): Promise<string | null> {
  if (!c.estimate_id) return null;
  const est = await loadEstimate(db, c.estimate_id);
  return est ? `${SITE_URL}/e/${est.id}?t=${est.access_token}#agreement` : null;
}

async function contactFor(db: SupabaseClient, c: ContractRow): Promise<Contact | null> {
  const viaCrm = c.crm_contact_id ? await crmContact(db, c.crm_contact_id) : null;
  if (viaCrm) return { ...viaCrm, email: viaCrm.email ?? c.email };
  if (!c.email) return null;
  const name = (c.client_name ?? '').split(' · ')[0] || c.email;
  return { portalClientId: null, proposalClientId: null, name, firstName: name.trim().split(/\s+/)[0] || 'there', email: c.email, phone: null, smsOptIn: false, smsSource: null };
}

/** The contract email (and a text, if they opted in), with the link to sign it. Reminders use it too. */
export function contractMessage(c: Pick<ContractRow, 'title'>, url: string, reminder = false): ClientMessage {
  return {
    subject: reminder ? `Reminder: please sign your ${c.title}` : `Your ${c.title} with Thrive Creative Studios`,
    eyebrow: reminder ? 'Friendly reminder' : 'Please sign',
    headline: reminder
      ? `Your ${c.title} is still waiting for your signature. It only takes a minute, and once it’s signed your invoice is ready to pay.`
      : `Thank you for accepting! Before we start, here’s our ${c.title}. It covers how we work together on this project and any after it, so you only sign it once. Read it and sign at the bottom of the same page as your estimate.`,
    detail: 'Your invoice unlocks for payment as soon as it’s signed.',
    ctaUrl: url,
    ctaLabel: 'Read & sign',
    sms: reminder ? `friendly reminder, your ${c.title} is waiting for your signature:` : `please read and sign your ${c.title} before we start:`,
  };
}

export async function contractContact(db: SupabaseClient, c: ContractRow) { return contactFor(db, c); }

async function sendContractEmail(db: SupabaseClient, c: ContractRow) {
  const contact = await contactFor(db, c);
  if (!contact) return { ok: false as const, error: 'No email address for them' };
  const url = await signUrl(db, c);
  if (!url) return { ok: false as const, error: 'The estimate it was sent with is gone.' };
  const report = await deliver(db, contact, contractMessage(c, url), { email: true, sms: true });
  await db.from('client_reminders').insert({
    target_type: 'contract', target_id: c.id, portal_client_id: contact.portalClientId, proposal_client_id: contact.proposalClientId,
    subject: `Sent the ${c.title}`,
    email_status: report.email.status, email_to: report.email.to, email_error: report.email.error,
    sms_status: report.sms.status, sms_to: report.sms.to, sms_error: report.sms.error,
  }).then(({ error }) => { if (error) console.error('[contracts] log failed', error.message); });
  return report.email.status === 'sent' ? { ok: true as const } : { ok: false as const, error: report.email.error ?? 'The email didn’t send' };
}

/** An unsigned contract an estimate's invoice should wait on, if any. */
export async function holdIdForEstimate(db: SupabaseClient, estimateId: string): Promise<string | null> {
  const est = await loadEstimate(db, estimateId);
  if (!est) return null;
  const r = await recipientFor(db, est);
  const { kind } = await kindFor(db, est);
  const list = await contractsOf(db, r, kind);
  if (list.some((c) => c.status === 'signed')) return null;
  return list.find((c) => c.status === 'sent')?.id ?? null;
}

/** What the estimate page shows: a contract waiting on them, else the signed one. */
export async function contractForEstimatePage(db: SupabaseClient, estimateId: string): Promise<ContractRow | null> {
  const est = await loadEstimate(db, estimateId);
  if (!est) return null;
  const list = await contractsOf(db, await recipientFor(db, est));
  return list.find((c) => c.status === 'sent') ?? list.find((c) => c.estimate_id === estimateId) ?? null;
}

export class ContractError extends Error {}

/** They sign: recorded with a fingerprint of the text, held invoices unlock, Lauren is told. */
export async function signContract(db: SupabaseClient, estimateId: string, contractId: string, who: { name: string; ip: string | null; ua: string | null }) {
  const shown = await contractForEstimatePage(db, estimateId);
  if (!shown || shown.id !== contractId) throw new ContractError('This agreement isn’t available on this page any more. Reply to the email it came in.');
  if (shown.status === 'signed') return shown;
  const at = new Date().toISOString();
  const { data, error } = await db.from('contracts').update({
    status: 'signed', signed_at: at, signed_name: who.name, signed_ip: who.ip, signed_user_agent: who.ua?.slice(0, 400) ?? null,
    signature_hash: signatureHash(shown.body, who.name, at),
  }).eq('id', contractId).eq('status', 'sent').select('*').maybeSingle();
  if (error) throw new ContractError('We couldn’t record that. Please try again.');
  if (!data) return (await db.from('contracts').select('*').eq('id', contractId).maybeSingle()).data as ContractRow;
  const signed = data as ContractRow;
  await supersedeOlder(db, signed).catch(() => undefined);

  // Every invoice waiting on it can be paid now.
  const { data: freed } = await db.from('portal_invoices').update({ contract_hold_id: null }).eq('contract_hold_id', contractId).select('id, invoice_number');
  const freedCount = freed?.length ?? 0;

  const contact = await contactFor(db, signed);
  if (contact) {
    await deliver(db, contact, {
      subject: `Signed: your ${signed.title}`,
      eyebrow: 'Thank you',
      headline: `Thanks, ${who.name.split(/\s+/)[0]}! Your ${signed.title} is signed (${longDay(at)}).${freedCount ? ' Your invoice is ready to pay in your client portal.' : ''}`,
      detail: 'You can read the signed copy any time from the same link.',
      ctaUrl: freedCount ? `${SITE_URL}/portal/invoices` : (await signUrl(db, signed)) ?? `${SITE_URL}/portal/dashboard`,
      ctaLabel: freedCount ? 'Pay your invoice' : 'View the signed copy',
      sms: null,
    }, { email: true, sms: false }).catch(() => undefined);
  }
  await tellLauren(
    `Signed: ${signed.title} — ${signed.client_name ?? who.name}`,
    `${who.name} signed the ${signed.title}${signed.client_name ? ` (${signed.client_name})` : ''}.${freedCount ? `\n\n${freedCount === 1 ? 'Their invoice is' : `${freedCount} invoices are`} now unlocked for payment.` : ''}\n\n${SITE_URL}/admin/contracts?id=${signed.id}`,
    `Signed: ${signed.title} by ${who.name}.${freedCount ? ' Invoice unlocked.' : ''} ${SITE_URL}/admin/contracts?id=${signed.id}`,
  ).catch(() => undefined);
  return signed;
}

export type ContractListRow = Omit<ContractRow, 'body'> & { estimate_number: string | null; held_invoices: number };

export async function listContracts(db: SupabaseClient): Promise<ContractListRow[]> {
  const { data, error } = await db.from('contracts')
    .select('id, kind, crm_contact_id, portal_client_id, estimate_id, crm_deal_id, client_name, email, title, template_version, status, sent_at, signed_at, signed_name, signed_ip, signature_hash, created_at')
    .order('created_at', { ascending: false }).limit(300);
  if (error || !data) return [];
  const estIds = [...new Set(data.map((c) => c.estimate_id).filter(Boolean))] as string[];
  const { data: ests } = estIds.length ? await db.from('estimates').select('id, estimate_number').in('id', estIds) : { data: [] };
  const num = new Map((ests ?? []).map((e) => [e.id as string, e.estimate_number as string]));
  const { data: holds } = await db.from('portal_invoices').select('contract_hold_id').in('contract_hold_id', data.map((c) => c.id));
  const held = new Map<string, number>();
  for (const h of holds ?? []) held.set(h.contract_hold_id as string, (held.get(h.contract_hold_id as string) ?? 0) + 1);
  return data.map((c) => ({ ...(c as Omit<ContractRow, 'body'>), estimate_number: c.estimate_id ? num.get(c.estimate_id) ?? null : null, held_invoices: held.get(c.id) ?? 0 }));
}

/**
 * Send a fresh copy from the current template (after Lauren changes the wording,
 * or to replace a lost one): the old one is marked replaced; invoices waiting on
 * it wait on the new one. A signed contract stays signed until the new one is.
 */
export async function resendFresh(db: SupabaseClient, contractId: string): Promise<ContractRow> {
  const { data: old } = await db.from('contracts').select('*').eq('id', contractId).maybeSingle();
  if (!old) throw new ContractError('Contract not found');
  if (!old.estimate_id) throw new ContractError('The estimate it was sent with is gone, so there’s no page to sign it on.');
  const est = await loadEstimate(db, old.estimate_id);
  if (!est) throw new ContractError('Estimate not found');
  const r = await recipientFor(db, est);
  const { kind, endClient } = await kindFor(db, est);
  // Waiting ones are replaced; a signed one stays until the fresh copy is signed.
  if (old.status === 'sent') await db.from('contracts').update({ status: 'void' }).eq('id', old.id);
  const made = await createContract(db, est, r, kind, endClient);
  if (!made) throw new ContractError('Couldn’t make the contract. Is migration 078 applied?');
  await db.from('portal_invoices').update({ contract_hold_id: made.id }).eq('contract_hold_id', old.id);
  // Once the new one is signed, the old signed one is superseded.
  return made;
}

/** Called after a signature: older signed contracts of the same kind are replaced by it. */
export async function supersedeOlder(db: SupabaseClient, c: ContractRow) {
  let q = db.from('contracts').update({ status: 'void' }).eq('kind', c.kind).eq('status', 'signed').neq('id', c.id).lt('signed_at', c.signed_at!);
  q = c.crm_contact_id ? q.eq('crm_contact_id', c.crm_contact_id) : q.ilike('email', c.email ?? '');
  await q;
}

export async function voidContract(db: SupabaseClient, contractId: string) {
  const { data } = await db.from('contracts').update({ status: 'void' }).eq('id', contractId).eq('status', 'sent').select('id').maybeSingle();
  if (!data) throw new ContractError('Only a contract that’s waiting to be signed can be cancelled');
  // Nothing waits on a cancelled contract.
  await db.from('portal_invoices').update({ contract_hold_id: null }).eq('contract_hold_id', contractId);
}

/** The client's pending contract link, for the portal's invoices page. */
export async function pendingSignUrlForPortal(db: SupabaseClient, portalId: string): Promise<string | null> {
  const { data: inv } = await db.from('portal_invoices').select('contract_hold_id').eq('client_id', portalId).not('contract_hold_id', 'is', null).limit(1).maybeSingle();
  if (!inv?.contract_hold_id) return null;
  const { data: c } = await db.from('contracts').select('estimate_id').eq('id', inv.contract_hold_id).maybeSingle();
  return c ? signUrl(db, c) : null;
}
