// Writing, sending and signing intern agreements (migration 097). Server only.
//
// The wording comes from Contracts → Templates ('intern', plus 'intern_consent'
// for a minor). The server alone decides who it goes to: the parent/guardian
// for a minor, else the intern. It's frozen when sent. Signing happens at
// /intern-agreement/<id>?t=<key>, the only part outside the admin sign-in.

import 'server-only';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import { z } from 'zod';
import { DOC_BUCKET } from './clientDocs';
import { deliver, type Contact } from './clientNotify';
import { tellLauren } from './agencyNotify';
import { fillContract } from './contracts';
import { formatLineMoney } from './lineItems';
import { SITE_URL } from './seo';
import { agreementPDF } from './internAgreementPDF';
import { SIGN_LINK_DAYS, agreementRecipient, dallasDay, dayText, type Intern } from './interns';
import {
  InternError, check, checkId, daySchema, getAgreement, getIntern, optionalDay, removeFile, storePdf, today, type AgreementRecord,
} from './internRepo';

export const draftSchema = z.object({
  scope: z.string().trim().min(1, 'Describe the work').max(6000, 'The scope is too long'),
  fee_cents: z.number({ message: 'Add the fee, or 0 if it’s unpaid' }).int().min(0).max(100_000_000, 'That fee is too large'),
  start_date: optionalDay('start date'),
  due_date: daySchema('due date'),
  cover_message: z.string().trim().min(1, 'Write a short message').max(3000, 'The message is too long'),
}).superRefine((v, ctx) => {
  if (v.start_date && v.due_date < v.start_date) ctx.addIssue({ code: 'custom', message: 'The due date is before the start date' });
});
export type DraftInput = z.output<typeof draftSchema>;

/** Single line breaks become paragraphs; runs of "- " lines stay one list. */
function scopeMarkdown(scope: string): string {
  const lines = scope.replace(/\r/g, '').split('\n').map((l) => l.trim()).filter(Boolean);
  const item = (l: string) => /^[-*]\s/.test(l);
  return lines.map((l, i) => (i === 0 ? l : `${item(l) && item(lines[i - 1]) ? '\n' : '\n\n'}${l}`)).join('');
}

async function compose(db: SupabaseClient, i: Intern, d: DraftInput): Promise<{ title: string; body: string }> {
  const { data, error } = await db.from('contract_templates').select('kind, title, body').in('kind', ['intern', 'intern_consent']);
  check(error, 'Loading the template');
  const main = data?.find((t) => t.kind === 'intern');
  const consent = data?.find((t) => t.kind === 'intern_consent');
  if (!main || (i.is_minor && !consent)) throw new InternError('The agreement template is missing. Run migration 097_interns.sql in Supabase.', 503);
  const contact = (...v: (string | null)[]) => v.filter(Boolean).join(' · ');
  const vars = {
    intern: i.name, name: i.name, role: i.role ?? '',
    date: dayText(today()), start_date: d.start_date ? dayText(d.start_date) : 'once this is signed', due_date: dayText(d.due_date),
    scope: scopeMarkdown(d.scope), fee: d.fee_cents ? formatLineMoney(d.fee_cents) : '$0 (unpaid)',
    intern_contact: contact(i.email, i.phone),
    guardian: i.guardian_name ?? '', guardian_contact: contact(i.guardian_email, i.guardian_phone),
    contacts: [
      `- **Intern:** ${contact(i.name, i.role, i.email, i.phone)}`,
      i.is_minor && `- **Parent or guardian:** ${contact(i.guardian_name, i.guardian_email, i.guardian_phone)}`,
      '- **Thrive Creative Studio:** Lauren Burrell · hello@thrivecreativestudios.org',
    ].filter(Boolean).join('\n'),
  };
  const body = [fillContract(main.body as string, vars), i.is_minor && `### ${consent!.title}\n\n${fillContract(consent!.body as string, vars)}`].filter(Boolean).join('\n\n');
  return { title: main.title as string, body };
}

/** The unsigned PDF as it would go out now; nothing is saved. */
export async function previewPdf(db: SupabaseClient, internId: string, d: DraftInput): Promise<{ pdf: string }> {
  const i = await getIntern(db, internId);
  const { title, body } = await compose(db, i, d);
  const pdf = await agreementPDF({ title, body, internName: i.name, minor: i.is_minor, guardianName: i.guardian_name });
  return { pdf: pdf.toString('base64') };
}

export async function saveDraft(db: SupabaseClient, internId: string, id: string | null, d: DraftInput): Promise<{ id: string }> {
  const i = await getIntern(db, internId);
  if (!id) {
    const { data, error } = await db.from('intern_agreements').insert({
      ...d, intern_id: internId, agreement_type: 'Intern Project Agreement', status: 'draft', generated: true, for_minor: i.is_minor,
    }).select('id').single();
    check(error, 'Saving the draft');
    return { id: data!.id as string };
  }
  const { data, error } = await db.from('intern_agreements').update({ ...d, for_minor: i.is_minor, updated_at: new Date().toISOString() })
    .eq('id', checkId(id)).eq('intern_id', internId).eq('status', 'draft').eq('generated', true).select('id').maybeSingle();
  check(error, 'Saving the draft');
  if (!data) throw new InternError('This agreement has already been sent. Reload to see it.', 409);
  return { id };
}

const signUrl = (id: string, token: string) => `${SITE_URL}/intern-agreement/${id}?t=${token}`;

const contactOf = (name: string, email: string): Contact => ({
  portalClientId: null, proposalClientId: null, name, firstName: name.trim().split(/\s+/)[0] || 'there',
  email, phone: null, smsOptIn: false, smsSource: null,
});

async function emailAgreement(db: SupabaseClient, a: { id: string; cover: string; name: string; email: string; token: string; expires: string }, pdf: Buffer): Promise<boolean> {
  // The subject never names the intern: it shows on lock screens and in Sent Items.
  const report = await deliver(db, contactOf(a.name, a.email), {
    subject: 'A project agreement for you to sign',
    eyebrow: 'Please sign',
    headline: a.cover,
    detail: `The full agreement is attached as a PDF. The quickest way to sign is the button below. You can also print it, sign it and email it back.\nThe link works until ${dayText(dallasDay(new Date(a.expires)))}. It’s private, so please don’t forward it.`,
    ctaUrl: signUrl(a.id, a.token),
    ctaLabel: 'Read & sign',
    sms: null,
  }, { email: true, sms: false }, {
    fromInbox: true,
    attachments: [{ filename: 'Thrive-Project-Agreement.pdf', content: pdf.toString('base64'), contentType: 'application/pdf' }],
  });
  if (report.email.status !== 'sent') console.error('[interns] agreement email', report.email.status);
  return report.email.status === 'sent';
}

const NOT_SENT = 'The email didn’t send. Check Settings → Email, then try again.';

/**
 * Sends a draft. `expectedTo` is the address the page showed: if the record has
 * changed since, nothing goes out. A failed email leaves it a draft.
 */
export async function sendAgreement(db: SupabaseClient, internId: string, id: string, expectedTo: string) {
  const [i, a] = await Promise.all([getIntern(db, internId), getAgreement(db, internId, id)]);
  if (a.status !== 'draft') throw new InternError('This agreement has already been sent. Reload to see it.', 409);
  const to = agreementRecipient(i);
  if (!to.email) throw new InternError(to.kind === 'guardian' ? 'Add the parent or guardian’s email first.' : 'Add their email first.');
  if (to.email !== expectedTo.trim().toLowerCase()) throw new InternError('Their contact details changed. Reload and check the address before sending.', 409);
  const d = draftSchema.parse(a);
  const { title, body } = await compose(db, i, d);
  const pdf = await agreementPDF({ title, body, internName: i.name, minor: i.is_minor, guardianName: i.guardian_name });
  const path = await storePdf(db, internId, id, 'agreement', pdf);
  const token = randomBytes(24).toString('hex');
  const expires = new Date(Date.now() + SIGN_LINK_DAYS * 86_400_000).toISOString();

  // Claimed before the email goes, so two clicks can't send it twice.
  const { data: claimed, error } = await db.from('intern_agreements').update({
    status: 'sent', date_sent: today(), agreement_type: title, body, intern_name: i.name, for_minor: i.is_minor,
    recipient_kind: to.kind, recipient_name: to.name, recipient_email: to.email,
    pdf_path: path, access_token: token, link_expires_at: expires, updated_at: new Date().toISOString(),
  }).eq('id', id).eq('status', 'draft').select('id').maybeSingle();
  if (error || !claimed) {
    await removeFile(db, path);
    check(error, 'Sending the agreement');
    throw new InternError('This agreement has already been sent. Reload to see it.', 409);
  }
  if (await emailAgreement(db, { id, cover: d.cover_message, name: to.name, email: to.email, token, expires }, pdf)) return { to: to.email };

  const { error: undo } = await db.from('intern_agreements').update({
    status: 'draft', date_sent: null, body: null, recipient_kind: null, recipient_name: null, recipient_email: null,
    pdf_path: null, access_token: null, link_expires_at: null,
  }).eq('id', id).eq('status', 'sent');
  if (undo) throw new InternError('The email didn’t send, but the agreement is still marked Sent. Cancel it and make a new one.', 502);
  await removeFile(db, path);
  throw new InternError(`${NOT_SENT} It’s saved as a draft.`, 502);
}

async function download(db: SupabaseClient, path: string): Promise<Buffer> {
  const { data, error } = await db.storage.from(DOC_BUCKET).download(path);
  if (error || !data) throw new InternError('Couldn’t open the stored PDF. Please try again.', 500);
  return Buffer.from(await data.arrayBuffer());
}

/** The same agreement to the same address again, with 30 more days on the link. */
export async function sendAgain(db: SupabaseClient, internId: string, id: string) {
  const a = await getAgreement(db, internId, id);
  if (a.status !== 'sent' || !a.pdf_path || !a.access_token || !a.recipient_email) throw new InternError('Only an agreement that’s waiting to be signed can be sent again.');
  const pdf = await download(db, a.pdf_path);
  const expires = new Date(Date.now() + SIGN_LINK_DAYS * 86_400_000).toISOString();
  const { data, error } = await db.from('intern_agreements').update({ link_expires_at: expires }).eq('id', id).eq('status', 'sent').select('id').maybeSingle();
  check(error, 'Sending the agreement');
  if (!data) throw new InternError('It was just signed or cancelled. Reload to see it.', 409);
  const ok = await emailAgreement(db, { id, cover: a.cover_message ?? '', name: a.recipient_name ?? '', email: a.recipient_email, token: a.access_token, expires }, pdf);
  if (!ok) throw new InternError(NOT_SENT, 502);
  return { to: a.recipient_email };
}

/** Its signing link stops working; the PDF stays on file. */
export async function cancelAgreement(db: SupabaseClient, internId: string, id: string) {
  const { data, error } = await db.from('intern_agreements').update({ status: 'cancelled', access_token: null, updated_at: new Date().toISOString() })
    .eq('id', checkId(id)).eq('intern_id', checkId(internId)).eq('status', 'sent').select('id').maybeSingle();
  check(error, 'Cancelling the agreement');
  if (!data) throw new InternError('Only an agreement that’s waiting to be signed can be cancelled.');
}

// ------------------------------------------------------------ signing

async function signedPdf(a: AgreementRecord): Promise<Buffer> {
  return agreementPDF({
    title: a.agreement_type, body: a.body ?? '', internName: a.intern_name ?? '', minor: a.for_minor,
    guardianName: a.recipient_kind === 'guardian' ? a.recipient_name : null,
    signature: { name: a.signed_name!, at: a.signed_at!, hash: a.signature_hash! },
  });
}

/** The signed copy's path, making it if that failed when it was signed. */
export async function signedCopyPath(db: SupabaseClient, a: AgreementRecord): Promise<string> {
  if (a.file_path) return a.file_path;
  if (!a.signed_name) throw new InternError('No signed copy yet.', 404);
  return fileSigned(db, a, await signedPdf(a));
}

async function fileSigned(db: SupabaseClient, a: AgreementRecord, pdf: Buffer): Promise<string> {
  const path = await storePdf(db, a.intern_id, a.id, 'signed', pdf);
  const { error } = await db.from('intern_agreements').update({ file_path: path, file_name: 'Signed-Agreement.pdf', file_size: pdf.length, file_type: 'application/pdf' }).eq('id', a.id);
  if (error) { await removeFile(db, path); check(error, 'Saving the signed copy'); }
  return path;
}

export type SigningView =
  | { state: 'open'; title: string; body: string; minor: boolean; internName: string }
  | { state: 'signed' }
  /** Wrong key, cancelled, expired or never existed: all look the same. */
  | { state: 'closed' };

async function byKey(db: SupabaseClient, id: string, token: string | undefined): Promise<AgreementRecord | null> {
  if (!token || !z.string().uuid().safeParse(id).success) return null;
  const { data } = await db.from('intern_agreements').select('*').eq('id', id).maybeSingle();
  const a = data as AgreementRecord | null;
  if (!a?.access_token) return null;
  const want = Buffer.from(a.access_token), got = Buffer.from(token);
  return want.length === got.length && timingSafeEqual(want, got) ? a : null;
}

const isOpen = (a: AgreementRecord) => a.status === 'sent' && !!a.body && !!a.link_expires_at && new Date(a.link_expires_at).getTime() > Date.now();

export async function signingView(db: SupabaseClient, id: string, token: string | undefined): Promise<SigningView> {
  const a = await byKey(db, id, token);
  if (a?.status === 'signed') return { state: 'signed' };
  if (!a || !isOpen(a)) return { state: 'closed' };
  return { state: 'open', title: a.agreement_type, body: a.body!, minor: a.for_minor, internName: a.intern_name ?? '' };
}

export async function signOnline(db: SupabaseClient, id: string, token: string, who: { name: string; ip: string | null; ua: string | null }) {
  const a = await byKey(db, id, token);
  if (a?.status === 'signed') return;
  if (!a || !isOpen(a)) throw new InternError('This link has expired or isn’t valid. Reply to the email it came in and I’ll send a new one.', 404);
  const at = new Date().toISOString();
  const hash = createHash('sha256').update(`${a.body}\n--\n${who.name}\n${at}`).digest('hex');
  const { data, error } = await db.from('intern_agreements').update({
    status: 'signed', date_signed: dallasDay(new Date(at)), signed_at: at, signed_name: who.name, signed_ip: who.ip, signed_user_agent: who.ua?.slice(0, 400) ?? null,
    signature_hash: hash, guardian_consent: a.for_minor && a.recipient_kind === 'guardian',
    // Replaced by the copy made below, if one was uploaded by hand meanwhile.
    file_path: null, file_name: null, file_size: null, file_type: null, updated_at: at,
  }).eq('id', id).eq('status', 'sent').select('*').maybeSingle();
  check(error, 'Signing');
  if (!data) return; // signed a moment ago in another tab
  const signed = { ...(data as AgreementRecord), signed_at: at };

  // It's signed whatever happens next; the copy can be made again from admin.
  try {
    if (a.file_path) await removeFile(db, a.file_path);
    const pdf = await signedPdf(signed);
    await fileSigned(db, signed, pdf);
    await deliver(db, contactOf(who.name, signed.recipient_email!), {
      subject: 'Your signed project agreement',
      eyebrow: 'Thank you',
      headline: 'Thanks for signing! Your signed copy is attached. Please keep it for your records.',
      ctaUrl: '', ctaLabel: '', sms: null,
    }, { email: true, sms: false }, { attachments: [{ filename: 'Thrive-Project-Agreement-Signed.pdf', content: pdf.toString('base64'), contentType: 'application/pdf' }] });
  } catch (e) {
    console.error('[interns] after signing', e instanceof Error ? e.name : 'error');
  }
  const link = `${SITE_URL}/admin/interns/${signed.intern_id}`;
  await tellLauren('Signed: an intern agreement', `An intern agreement was just signed online${signed.for_minor ? ' by a parent or guardian' : ''}.\n\nSee it: ${link}`, `An intern agreement was just signed. ${link}`).catch(() => undefined);
}
