// Writing, sending and signing intern agreements (migration 097). Server only.
//
// The wording comes from Contracts → Templates ('intern', plus 'intern_consent'
// for a minor). The server alone decides who it goes to: the intern, and the
// parent/guardian too for a minor, each with their own key (098). It's frozen
// when sent. They sign at /intern-agreement/<id>?t=<key>, the only part outside
// the admin sign-in; once they all have, Lauren signs in admin and it's done.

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
import { SIGN_LINK_DAYS, agreementSigners, dallasDay, dayText, type Intern } from './interns';
import {
  InternError, check, checkId, checkProject, daySchema, getAgreement, getIntern, getSigners, optionalDay, removeFile, storePdf, today,
  type AgreementRecord, type SignerRecord,
} from './internRepo';

export const draftSchema = z.object({
  scope: z.string().trim().min(1, 'Describe the work').max(6000, 'The scope is too long'),
  fee_cents: z.number({ message: 'Add the fee, or 0 if it’s unpaid' }).int().min(0).max(100_000_000, 'That fee is too large'),
  start_date: optionalDay('start date'),
  due_date: daySchema('due date'),
  cover_message: z.string().trim().min(1, 'Write a short message').max(3000, 'The message is too long'),
  /** The intern's project it's for (101). */
  project_id: z.string().uuid().nullish().transform((v) => v ?? null),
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
  await checkProject(db, internId, d.project_id);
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

type Going = Pick<SignerRecord, 'id' | 'name' | 'email' | 'access_token'>;

/** Each person's own email and link. Returns the addresses it didn't reach. */
async function emailSigners(db: SupabaseClient, a: { id: string; cover: string; expires: string }, people: Going[], pdf: Buffer): Promise<string[]> {
  const results = await Promise.all(people.map(async (x) => {
    let ok = false;
    try {
      // The subject never names the intern: it shows on lock screens and in Sent Items.
      const report = await deliver(db, contactOf(x.name, x.email), {
        subject: 'A project agreement for you to sign',
        eyebrow: 'Please sign',
        headline: a.cover,
        detail: `The full agreement is attached as a PDF. The quickest way to sign is the button below. You can also print it, sign it and email it back.\nThe link works until ${dayText(dallasDay(new Date(a.expires)))}. It’s only for you, so please don’t forward it.`,
        ctaUrl: signUrl(a.id, x.access_token),
        ctaLabel: 'Read & sign',
        sms: null,
      }, { email: true, sms: false }, {
        fromInbox: true,
        attachments: [{ filename: 'Thrive-Project-Agreement.pdf', content: pdf.toString('base64'), contentType: 'application/pdf' }],
      });
      ok = report.email.status === 'sent';
    } catch { /* counted as not sent */ }
    if (!ok) console.error('[interns] agreement email not sent');
    const { error } = await db.from('intern_agreement_signers').update({ emailed_at: ok ? new Date().toISOString() : null }).eq('id', x.id);
    if (error) console.error('[interns] agreement email not recorded', error.code);
    return ok ? null : x.email;
  }));
  return results.filter((x) => x !== null);
}

const NOT_SENT = 'The email didn’t send. Check Settings → Email, then try again.';

/**
 * Sends a draft to everyone who signs it. `expected` is the addresses the page
 * showed: if the record has changed since, nothing goes out. If no email sends,
 * it stays a draft; if only some do, the page says who to send it to again.
 */
export async function sendAgreement(db: SupabaseClient, internId: string, id: string, expected: string[]) {
  const [i, a] = await Promise.all([getIntern(db, internId), getAgreement(db, internId, id)]);
  if (a.status !== 'draft') throw new InternError('This agreement has already been sent. Reload to see it.', 409);
  const signers = agreementSigners(i).map((x) => {
    if (!x.email) throw new InternError(x.kind === 'guardian' ? 'Add the parent or guardian’s email first.' : 'Add the intern’s email first.');
    return { ...x, email: x.email, agreement_id: id, access_token: randomBytes(24).toString('hex') };
  });
  const same = (list: string[]) => list.map((x) => x.trim().toLowerCase()).join('\n');
  if (same(signers.map((x) => x.email)) !== same(expected)) throw new InternError('Their contact details changed. Reload and check the addresses before sending.', 409);
  const d = draftSchema.parse(a);
  const { title, body } = await compose(db, i, d);
  const pdf = await agreementPDF({ title, body, internName: i.name, minor: i.is_minor, guardianName: i.guardian_name });
  const path = await storePdf(db, internId, id, 'agreement', pdf);
  const expires = new Date(Date.now() + SIGN_LINK_DAYS * 86_400_000).toISOString();

  // Claimed before the emails go, so two clicks can't send it twice.
  const { data: claimed, error } = await db.from('intern_agreements').update({
    status: 'sent', date_sent: today(), agreement_type: title, body, intern_name: i.name, for_minor: i.is_minor,
    pdf_path: path, link_expires_at: expires, ready_at: null, updated_at: new Date().toISOString(),
  }).eq('id', id).eq('status', 'draft').select('id').maybeSingle();
  if (error || !claimed) {
    await removeFile(db, path);
    check(error, 'Sending the agreement');
    throw new InternError('This agreement has already been sent. Reload to see it.', 409);
  }

  const backToDraft = async () => {
    const { error: a1 } = await db.from('intern_agreement_signers').delete().eq('agreement_id', id);
    const { error: a2 } = await db.from('intern_agreements').update({ status: 'draft', date_sent: null, body: null, pdf_path: null, link_expires_at: null }).eq('id', id).eq('status', 'sent');
    if (a1 || a2) throw new InternError('It didn’t send, but the agreement is still marked Sent. Cancel it and make a new one.', 502);
    await removeFile(db, path);
  };
  const { data: rows, error: noSigners } = await db.from('intern_agreement_signers').insert(signers).select('*');
  if (noSigners || !rows) { await backToDraft(); check(noSigners, 'Sending the agreement'); throw new InternError(NOT_SENT, 502); }

  const missed = await emailSigners(db, { id, cover: d.cover_message, expires }, rows as SignerRecord[], pdf);
  if (missed.length === signers.length) {
    await backToDraft();
    throw new InternError(`${NOT_SENT} It’s saved as a draft.`, 502);
  }
  return { to: signers.map((x) => x.email).filter((x) => !missed.includes(x)), missed };
}

async function download(db: SupabaseClient, path: string): Promise<Buffer> {
  const { data, error } = await db.storage.from(DOC_BUCKET).download(path);
  if (error || !data) throw new InternError('Couldn’t open the stored PDF. Please try again.', 500);
  return Buffer.from(await data.arrayBuffer());
}

/** The same agreement again to whoever hasn't signed, with 30 more days on the links. */
export async function sendAgain(db: SupabaseClient, internId: string, id: string) {
  const [a, signers] = await Promise.all([getAgreement(db, internId, id), getSigners(db, checkId(id))]);
  const left = signers.filter((x) => !x.signed_at);
  if (a.status !== 'sent' || !a.pdf_path || !left.length) throw new InternError('Nobody is left to sign this one. Reload to see it.', 409);
  const pdf = await download(db, a.pdf_path);
  const expires = new Date(Date.now() + SIGN_LINK_DAYS * 86_400_000).toISOString();
  const { data, error } = await db.from('intern_agreements').update({ link_expires_at: expires }).eq('id', id).eq('status', 'sent').select('id').maybeSingle();
  check(error, 'Sending the agreement');
  if (!data) throw new InternError('It was just signed or cancelled. Reload to see it.', 409);
  const missed = await emailSigners(db, { id, cover: a.cover_message ?? '', expires }, left, pdf);
  if (missed.length === left.length) throw new InternError(NOT_SENT, 502);
  return { to: left.map((x) => x.email).filter((x) => !missed.includes(x)), missed };
}

/** Its signing links stop working; the PDF stays on file. */
export async function cancelAgreement(db: SupabaseClient, internId: string, id: string) {
  const { data, error } = await db.from('intern_agreements').update({ status: 'cancelled', updated_at: new Date().toISOString() })
    .eq('id', checkId(id)).eq('intern_id', checkId(internId)).eq('status', 'sent').select('id').maybeSingle();
  check(error, 'Cancelling the agreement');
  if (!data) throw new InternError('Only an agreement that’s waiting to be signed can be cancelled.');
}

// ------------------------------------------------------------ signing

const hashOf = (...parts: string[]) => createHash('sha256').update(parts.join('\n--\n')).digest('hex');

export type SigningView =
  | { state: 'open'; title: string; body: string; as: SignerRecord['kind']; minor: boolean; internName: string }
  /** They've signed; `finished` once Lauren has too. */
  | { state: 'signed'; finished: boolean }
  /** Wrong key, cancelled, expired or never existed: all look the same. */
  | { state: 'closed' };

/** The agreement and whose key this is. */
async function byKey(db: SupabaseClient, id: string, token: string | undefined): Promise<{ a: AgreementRecord; me: SignerRecord } | null> {
  if (!token || !z.string().uuid().safeParse(id).success) return null;
  const got = Buffer.from(token);
  const me = (await getSigners(db, id)).find((x) => {
    const want = Buffer.from(x.access_token);
    return want.length === got.length && timingSafeEqual(want, got);
  });
  if (!me) return null;
  const { data } = await db.from('intern_agreements').select('*').eq('id', id).maybeSingle();
  return data ? { a: data as AgreementRecord, me } : null;
}

const isOpen = (a: AgreementRecord) => a.status === 'sent' && !!a.body && !!a.link_expires_at && new Date(a.link_expires_at).getTime() > Date.now();

export async function signingView(db: SupabaseClient, id: string, token: string | undefined): Promise<SigningView> {
  const found = await byKey(db, id, token);
  if (!found || found.a.status === 'cancelled') return { state: 'closed' };
  const { a, me } = found;
  if (a.status === 'signed') return { state: 'signed', finished: true };
  if (me.signed_at) return { state: 'signed', finished: false };
  if (!isOpen(a)) return { state: 'closed' };
  return { state: 'open', title: a.agreement_type, body: a.body!, as: me.kind, minor: a.for_minor, internName: a.intern_name ?? '' };
}

export async function signOnline(db: SupabaseClient, id: string, token: string, who: { name: string; ip: string | null; ua: string | null }) {
  const found = await byKey(db, id, token);
  if (found && found.a.status !== 'cancelled' && (found.me.signed_at || found.a.status === 'signed')) return;
  if (!found || !isOpen(found.a)) throw new InternError('This link has expired or isn’t valid. Reply to the email it came in and I’ll send a new one.', 404);
  const { a, me } = found;
  const at = new Date().toISOString();
  const { data, error } = await db.from('intern_agreement_signers').update({
    signed_at: at, signed_name: who.name, signed_ip: who.ip, signed_user_agent: who.ua?.slice(0, 400) ?? null,
    signature_hash: hashOf(a.body!, me.kind, who.name, at),
  }).eq('id', me.id).is('signed_at', null).select('id').maybeSingle();
  check(error, 'Signing');
  if (!data) return; // signed a moment ago in another tab

  // Their signature is recorded whatever happens next.
  if (me.kind === 'guardian') {
    const { error: e } = await db.from('intern_agreements').update({ guardian_consent: true }).eq('id', id);
    if (e) console.error('[interns] consent not recorded', e.code);
  }
  try {
    if ((await getSigners(db, id)).some((x) => !x.signed_at)) return;
    // Two people finishing at once tell Lauren once.
    const { data: last } = await db.from('intern_agreements').update({ ready_at: at }).eq('id', id).eq('status', 'sent').is('ready_at', null).select('id').maybeSingle();
    if (!last) return;
    const link = `${SITE_URL}/admin/interns/${a.intern_id}`;
    await tellLauren('Your turn to sign: an intern agreement', `Everyone else has signed an intern agreement. It’s waiting for your signature.\n\nSign it: ${link}`, `An intern agreement is ready for you to sign. ${link}`);
  } catch (e) {
    console.error('[interns] after signing', e instanceof Error ? e.name : 'error');
  }
}

/** Lauren signs last, in admin: that completes it, and everyone gets the finished copy. */
export async function countersign(db: SupabaseClient, internId: string, id: string, name: string): Promise<{ missed: string[] }> {
  const [a, signers] = await Promise.all([getAgreement(db, internId, id), getSigners(db, checkId(id))]);
  if (a.status !== 'sent' || !a.body) throw new InternError('This one isn’t waiting to be signed. Reload to see it.', 409);
  if (!signers.length || signers.some((x) => !x.signed_at)) throw new InternError('You sign last. Not everyone has signed yet.', 409);
  const at = new Date().toISOString();
  const { data, error } = await db.from('intern_agreements').update({
    status: 'signed', date_signed: dallasDay(new Date(at)), signed_at: at, signed_name: name,
    signature_hash: hashOf(a.body, ...signers.map((x) => x.signature_hash!), name, at),
    guardian_consent: signers.some((x) => x.kind === 'guardian'),
    // Replaced by the copy made below, if one was uploaded by hand meanwhile.
    file_path: null, file_name: null, file_size: null, file_type: null, updated_at: at,
  }).eq('id', id).eq('status', 'sent').select('*').maybeSingle();
  check(error, 'Signing');
  if (!data) throw new InternError('It was just signed or cancelled. Reload to see it.', 409);
  const done = { ...(data as AgreementRecord), signed_at: at };

  // It's signed whatever happens next; View signed copy makes the PDF again.
  try {
    if (a.file_path) await removeFile(db, a.file_path);
    const pdf = await signedPdf(done, signers);
    await fileSigned(db, done, pdf);
    const sent = await Promise.all(signers.map(async (x) => {
      try {
        const report = await deliver(db, contactOf(x.name, x.email), {
          subject: 'Your signed project agreement',
          eyebrow: 'All signed',
          headline: 'Everyone has signed. Your finished copy is attached. Please keep it for your records.',
          ctaUrl: '', ctaLabel: '', sms: null,
        }, { email: true, sms: false }, { fromInbox: true, attachments: [{ filename: 'Thrive-Project-Agreement-Signed.pdf', content: pdf.toString('base64'), contentType: 'application/pdf' }] });
        return report.email.status === 'sent' ? null : x.email;
      } catch { return x.email; }
    }));
    return { missed: sent.filter((x) => x !== null) };
  } catch (e) {
    console.error('[interns] after signing', e instanceof Error ? e.name : 'error');
    return { missed: signers.map((x) => x.email) };
  }
}

async function signedPdf(a: AgreementRecord, signers: SignerRecord[]): Promise<Buffer> {
  return agreementPDF({
    title: a.agreement_type, body: a.body ?? '', internName: a.intern_name ?? '', minor: a.for_minor,
    guardianName: signers.find((x) => x.kind === 'guardian')?.name ?? null,
    signatures: [
      ...signers.map((x) => ({ by: x.kind, name: x.signed_name!, at: x.signed_at!, hash: x.signature_hash! })),
      { by: 'studio' as const, name: a.signed_name!, at: a.signed_at!, hash: a.signature_hash! },
    ],
  });
}

/** The signed copy's path, making it if that failed when it was signed. */
export async function signedCopyPath(db: SupabaseClient, a: AgreementRecord): Promise<string> {
  if (a.file_path) return a.file_path;
  if (!a.signed_name) throw new InternError('No signed copy yet.', 404);
  return fileSigned(db, a, await signedPdf(a, await getSigners(db, a.id)));
}

async function fileSigned(db: SupabaseClient, a: AgreementRecord, pdf: Buffer): Promise<string> {
  const path = await storePdf(db, a.intern_id, a.id, 'signed', pdf);
  const { error } = await db.from('intern_agreements').update({ file_path: path, file_name: 'Signed-Agreement.pdf', file_size: pdf.length, file_type: 'application/pdf' }).eq('id', a.id);
  if (error) { await removeFile(db, path); check(error, 'Saving the signed copy'); }
  return path;
}
