// Interns (migrations 097, 098, 101): every database and file read or write. Server only.
//
// These rows hold minors' and parents' details. Errors sent to the browser are
// always one of the plain messages below, and logs carry only an error code —
// never a name, address, database message or file path.

import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { requireAdmin } from './adminAuth';
import { DOC_BUCKET } from './clientDocs';
import {
  FILE_MAX, FILE_TYPES, consentMissing, dallasDay, paymentTotals, projectSummary, sortProjects,
  type ClientProject, type Intern, type InternAgreement, type InternPayment, type InternProject, type InternRow, type SignerKind,
} from './interns';

export class InternError extends Error {
  constructor(message: string, readonly status = 400) { super(message); }
}

type DbError = { code?: string } | null;

/** Throws a safe message for a database error; the code alone is logged. */
export function check(error: DbError, what: string): void {
  if (!error) return;
  if (['42P01', 'PGRST205', '42703', 'PGRST204'].includes(error.code ?? '')) throw new InternError('Run migrations 097_interns.sql, 098_intern_signers.sql and 101_intern_projects.sql in Supabase to turn this on.', 503);
  console.error('[interns]', what, error.code ?? 'unknown');
  throw new InternError(`${what} didn’t work. Please try again.`, 500);
}

/** Wraps an admin route: sign-in first, safe errors, never cached. */
export async function internRoute(req: Request, run: (db: SupabaseClient) => Promise<unknown>): Promise<NextResponse> {
  const auth = await requireAdmin(req);
  if (!auth.ok) return auth.response;
  const headers = { 'Cache-Control': 'private, no-store' };
  try {
    return NextResponse.json({ ok: true, data: (await run(auth.db)) ?? null }, { headers });
  } catch (e) {
    if (e instanceof InternError) return NextResponse.json({ error: e.message }, { status: e.status, headers });
    if (e instanceof z.ZodError) return NextResponse.json({ error: e.issues[0]?.message ?? 'Check the form and try again.' }, { status: 400, headers });
    console.error('[interns] unexpected', e instanceof Error ? e.name : 'error');
    return NextResponse.json({ error: 'Something went wrong. Please try again.' }, { status: 500, headers });
  }
}

export const readBody = async (req: Request): Promise<unknown> => req.json().catch(() => null);

const uuid = z.string().uuid();
export function checkId(id: string): string {
  if (!uuid.safeParse(id).success) throw new InternError('Not found', 404);
  return id;
}

// ------------------------------------------------------------ input

const text = (max: number, label: string) =>
  z.string().trim().max(max, `${label} is too long`).nullish().transform((v) => v || null);
const email = (label: string) =>
  z.string().trim().max(254).nullish().transform((v) => v?.toLowerCase() || null)
    .refine((v) => !v || z.string().email().safeParse(v).success, `${label} doesn’t look right`);
export const daySchema = (label: string) =>
  z.string().regex(/^\d{4}-\d{2}-\d{2}$/, `Pick the ${label}`)
    .refine((v) => { const d = new Date(`${v}T00:00:00Z`); return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v; }, `Pick the ${label}`);
export const optionalDay = (label: string) => z.union([z.literal(''), daySchema(label)]).nullish().transform((v) => v || null);

export const internSchema = z.object({
  name: z.string({ message: 'Add their name' }).trim().min(1, 'Add their name').max(160),
  email: email('Their email'),
  phone: text(40, 'The phone number'),
  role: text(160, 'The role'),
  engagement: z.enum(['ongoing', 'project']),
  start_date: optionalDay('start date'),
  status: z.enum(['active', 'inactive', 'completed']),
  is_minor: z.boolean(),
  guardian_name: text(160, 'The parent or guardian’s name'),
  guardian_email: email('The parent or guardian’s email'),
  guardian_phone: text(40, 'The parent or guardian’s phone'),
  notes: text(8000, 'The note'),
}).superRefine((v, ctx) => {
  if (!v.is_minor) return;
  if (!v.guardian_name) ctx.addIssue({ code: 'custom', message: 'Add the parent or guardian’s name' });
  else if (!v.guardian_email && !v.guardian_phone) ctx.addIssue({ code: 'custom', message: 'Add an email or phone for the parent or guardian' });
}).transform((v) => (v.is_minor ? v : { ...v, guardian_name: null, guardian_email: null, guardian_phone: null }));

export const paymentSchema = z.object({
  paid_on: daySchema('date'),
  amount_cents: z.number({ message: 'Add the amount' }).int().min(1, 'Add the amount').max(100_000_000, 'That amount is too large'),
  project: text(300, 'The description'),
  method: text(60, 'The method'),
  status: z.enum(['pending', 'paid']),
  reference: text(300, 'The reference note'),
  project_id: z.string().uuid().nullish().transform((v) => v ?? null),
});

export const projectSchema = z.object({
  name: z.string({ message: 'Name the project' }).trim().min(1, 'Name the project').max(160, 'The name is too long'),
  scope: text(6000, 'The description'),
  fee_cents: z.number().int().min(0).max(100_000_000, 'That fee is too large').nullable(),
  start_date: optionalDay('start date'),
  due_date: optionalDay('due date'),
  status: z.enum(['planned', 'in_progress', 'done']),
  portal_project_id: z.string().uuid().nullish().transform((v) => v ?? null),
}).superRefine((v, ctx) => {
  if (v.start_date && v.due_date && v.due_date < v.start_date) ctx.addIssue({ code: 'custom', message: 'The due date is before the start date' });
});

/** An agreement that's only filed here (signed on paper, sent another way). */
export const filedSchema = z.object({
  agreement_type: z.string().trim().min(1, 'Pick the type').max(160),
  status: z.enum(['sent', 'signed']),
  date_sent: optionalDay('date sent'),
  date_signed: optionalDay('date signed'),
  guardian_consent: z.boolean(),
}).superRefine((v, ctx) => {
  if (v.status === 'signed' && !v.date_signed) ctx.addIssue({ code: 'custom', message: 'Add the date it was signed' });
}).transform((v) => (v.status === 'signed' ? v : { ...v, date_signed: null }));

// ------------------------------------------------------------ reads

const INTERN_COLS = 'id, name, email, phone, role, engagement, start_date, status, is_minor, guardian_name, guardian_email, guardian_phone, notes, created_at';
const PAYMENT_COLS = 'id, paid_on, amount_cents, project, method, status, reference, project_id';
const PROJECT_COLS = 'id, name, scope, fee_cents, start_date, due_date, status, portal_project_id';

/** The whole row, for the server only. */
export type AgreementRecord = {
  id: string; intern_id: string; project_id: string | null; agreement_type: string; status: InternAgreement['status'];
  date_sent: string | null; date_signed: string | null; guardian_consent: boolean;
  file_path: string | null; file_name: string | null; file_size: number | null; file_type: string | null;
  generated: boolean; scope: string | null; fee_cents: number | null; start_date: string | null; due_date: string | null; cover_message: string | null;
  body: string | null; intern_name: string | null; for_minor: boolean;
  pdf_path: string | null; link_expires_at: string | null; ready_at: string | null;
  signed_at: string | null; signed_name: string | null; signature_hash: string | null; created_at: string;
};

/** One person's own link and signature (098), for the server only. */
export type SignerRecord = {
  id: string; agreement_id: string; kind: SignerKind; name: string; email: string; access_token: string; emailed_at: string | null;
  signed_at: string | null; signed_name: string | null; signature_hash: string | null;
};

export const getSigners = async (db: SupabaseClient, agreementId: string): Promise<SignerRecord[]> => {
  const { data, error } = await db.from('intern_agreement_signers').select('*').eq('agreement_id', agreementId);
  check(error, 'Loading who signs');
  return bySigner((data ?? []) as SignerRecord[]);
};
/** The intern first, then the parent/guardian. */
const bySigner = (list: SignerRecord[]) => [...list].sort((a, b) => Number(a.kind === 'guardian') - Number(b.kind === 'guardian'));

/** What the admin page may see: no paths, no link keys. */
const forPage = (a: AgreementRecord, signers: SignerRecord[]): InternAgreement => ({
  id: a.id, project_id: a.project_id, agreement_type: a.agreement_type, status: a.status, date_sent: a.date_sent, date_signed: a.date_signed,
  guardian_consent: a.guardian_consent, generated: a.generated, for_minor: a.for_minor,
  scope: a.scope, fee_cents: a.fee_cents, start_date: a.start_date, due_date: a.due_date, cover_message: a.cover_message,
  signers: bySigner(signers).map((x) => ({ kind: x.kind, name: x.name, email: x.email, emailed: !!x.emailed_at, signed_name: x.signed_name, signed_at: x.signed_at })),
  ready: a.status === 'sent' && signers.length > 0 && signers.every((x) => x.signed_at),
  signed_name: a.signed_name, link_expires_at: a.link_expires_at,
  file_name: a.file_name, has_file: !!a.file_path || !!a.signed_name, has_pdf: !!a.pdf_path,
});

/** Every row, past the 1,000-row page limit, so totals are never short. */
async function all<T>(what: string, page: (from: number, to: number) => PromiseLike<{ data: unknown; error: DbError }>): Promise<T[]> {
  const out: T[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await page(from, from + 999);
    check(error, what);
    const rows = (data ?? []) as T[];
    out.push(...rows);
    if (rows.length < 1000) return out;
  }
}

export async function listInterns(db: SupabaseClient): Promise<InternRow[]> {
  const what = 'Loading interns';
  type A = { intern_id: string; status: InternAgreement['status']; guardian_consent: boolean; ready_at: string | null };
  const [interns, payments, agreements, projects] = await Promise.all([
    all<Intern>(what, (a, b) => db.from('interns').select('id, name, role, engagement, status, start_date, is_minor').order('name').order('id').range(a, b)),
    all<InternPayment & { intern_id: string }>(what, (a, b) => db.from('intern_payments').select('intern_id, amount_cents, status').order('id').range(a, b)),
    all<A>(what, (a, b) => db.from('intern_agreements').select('intern_id, status, guardian_consent, ready_at').order('created_at', { ascending: false }).order('id').range(a, b)),
    all<InternProject & { intern_id: string }>(what, (a, b) => db.from('intern_projects').select('intern_id, name, status, due_date').order('id').range(a, b)),
  ]);
  const group = <T extends { intern_id: string }>(rows: T[]) => {
    const m = new Map<string, T[]>();
    for (const r of rows) m.set(r.intern_id, [...(m.get(r.intern_id) ?? []), r]);
    return m;
  };
  const pay = group(payments), agr = group(agreements), proj = group(projects);
  return interns.map((i) => {
    const t = paymentTotals(pay.get(i.id) ?? []);
    const mine = agr.get(i.id) ?? [];
    const latest = mine.find((a) => a.status === 'sent' || a.status === 'signed');
    return {
      id: i.id, name: i.name, role: i.role, status: i.status, start_date: i.start_date, is_minor: i.is_minor, engagement: i.engagement,
      ...projectSummary(proj.get(i.id) ?? []),
      paid_cents: t.paid, pending_cents: t.pending,
      agreement: !latest ? null : latest.status === 'signed' ? 'signed' : latest.ready_at ? 'ready' : 'sent',
      consent_missing: consentMissing(i.is_minor, mine),
    };
  });
}

export async function getIntern(db: SupabaseClient, id: string): Promise<Intern> {
  const { data, error } = await db.from('interns').select(INTERN_COLS).eq('id', checkId(id)).maybeSingle();
  check(error, 'Loading this intern');
  if (!data) throw new InternError('This intern isn’t here any more.', 404);
  return data as Intern;
}

export async function internDetail(db: SupabaseClient, id: string) {
  const intern = await getIntern(db, id);
  const [payments, agreements, projects, portal, clients] = await Promise.all([
    all<InternPayment>('Loading payments', (a, b) => db.from('intern_payments').select(PAYMENT_COLS).eq('intern_id', id)
      .order('paid_on', { ascending: false }).order('id').range(a, b)),
    all<AgreementRecord>('Loading agreements', (a, b) => db.from('intern_agreements').select('*').eq('intern_id', id)
      .order('created_at', { ascending: false }).order('id').range(a, b)),
    all<InternProject>('Loading projects', (a, b) => db.from('intern_projects').select(PROJECT_COLS).eq('intern_id', id).order('id').range(a, b)),
    all<{ id: string; name: string; client_id: string; archived: boolean | null }>('Loading client projects', (a, b) => db.from('portal_projects').select('id, name, client_id, archived').order('id').range(a, b)),
    all<{ id: string; full_name: string | null; company_name: string | null }>('Loading client projects', (a, b) => db.from('portal_clients').select('id, full_name, company_name').order('id').range(a, b)),
  ]);
  const clientName = new Map(clients.map((c) => [c.id, c.company_name || c.full_name || 'Client']));
  const clientProjects: ClientProject[] = portal
    .map((x) => ({ id: x.id, name: x.name, client: clientName.get(x.client_id) ?? 'Client', archived: !!x.archived }))
    .sort((a, b) => a.client.localeCompare(b.client) || a.name.localeCompare(b.name));
  const signers: SignerRecord[] = [];
  // In batches, so a long list of ids never makes the request too big.
  for (let n = 0; n < agreements.length; n += 100) {
    const { data, error } = await db.from('intern_agreement_signers').select('*').in('agreement_id', agreements.slice(n, n + 100).map((a) => a.id));
    check(error, 'Loading who signs');
    signers.push(...((data ?? []) as SignerRecord[]));
  }
  return { intern, payments, projects: sortProjects(projects), client_projects: clientProjects, agreements: agreements.map((a) => forPage(a, signers.filter((x) => x.agreement_id === a.id))) };
}

// ------------------------------------------------------------ interns, projects and payments

const now = () => new Date().toISOString();

export async function createIntern(db: SupabaseClient, input: z.output<typeof internSchema>): Promise<{ id: string }> {
  const { data, error } = await db.from('interns').insert(input).select('id').single();
  check(error, 'Saving the intern');
  return { id: data!.id as string };
}

export async function updateIntern(db: SupabaseClient, id: string, input: z.output<typeof internSchema>) {
  const { data, error } = await db.from('interns').update({ ...input, updated_at: now() }).eq('id', checkId(id)).select('id').maybeSingle();
  check(error, 'Saving the intern');
  if (!data) throw new InternError('This intern isn’t here any more.', 404);
}

/** Deletes an intern with their payments, agreements and files. The typed name must match. */
export async function deleteIntern(db: SupabaseClient, id: string, typed: string) {
  const intern = await getIntern(db, id);
  const same = (s: string) => s.trim().replace(/\s+/g, ' ').toLowerCase();
  if (same(typed) !== same(intern.name)) throw new InternError('Type their full name exactly to delete them.');
  const rows = await all<{ id: string }>('Loading agreements', (a, b) => db.from('intern_agreements').select('id').eq('intern_id', id).order('id').range(a, b));
  // Files first: if that fails, the record stays so it can be tried again.
  for (const r of rows) await removeFolder(db, folderOf(id, r.id));
  const { error } = await db.from('interns').delete().eq('id', id);
  check(error, 'Deleting the intern');
}

/** A project may only be linked to its own intern's payments and agreements. */
export async function checkProject(db: SupabaseClient, internId: string, projectId: string | null) {
  if (!projectId) return;
  const { data, error } = await db.from('intern_projects').select('id').eq('id', checkId(projectId)).eq('intern_id', checkId(internId)).maybeSingle();
  check(error, 'Loading the project');
  if (!data) throw new InternError('That project isn’t here any more.', 404);
}

export async function saveProject(db: SupabaseClient, internId: string, projectId: string | null, input: z.output<typeof projectSchema>) {
  if (!projectId) {
    await getIntern(db, internId);
    const { error } = await db.from('intern_projects').insert({ ...input, intern_id: internId });
    return check(error, 'Saving the project');
  }
  const { data, error } = await db.from('intern_projects').update({ ...input, updated_at: now() })
    .eq('id', checkId(projectId)).eq('intern_id', checkId(internId)).select('id').maybeSingle();
  check(error, 'Saving the project');
  if (!data) throw new InternError('That project isn’t here any more.', 404);
}

/** Its agreements and payments stay; a payment with no description keeps the project's name. */
export async function deleteProject(db: SupabaseClient, internId: string, projectId: string) {
  const { data, error } = await db.from('intern_projects').select('name').eq('id', checkId(projectId)).eq('intern_id', checkId(internId)).maybeSingle();
  check(error, 'Deleting the project');
  if (!data) return;
  const named = await db.from('intern_payments').update({ project: data.name }).eq('project_id', projectId).is('project', null);
  check(named.error, 'Deleting the project');
  const gone = await db.from('intern_projects').delete().eq('id', projectId);
  check(gone.error, 'Deleting the project');
}

/** Files an agreement under a project (or none). Allowed at any status: the document itself doesn't change. */
export async function setAgreementProject(db: SupabaseClient, internId: string, id: string, projectId: string | null) {
  await getAgreement(db, internId, id);
  await checkProject(db, internId, projectId);
  const { error } = await db.from('intern_agreements').update({ project_id: projectId }).eq('id', id);
  check(error, 'Saving the project');
}

export async function savePayment(db: SupabaseClient, internId: string, paymentId: string | null, input: z.output<typeof paymentSchema>) {
  await checkProject(db, internId, input.project_id);
  if (!paymentId) {
    await getIntern(db, internId);
    const { error } = await db.from('intern_payments').insert({ ...input, intern_id: internId });
    return check(error, 'Saving the payment');
  }
  const { data, error } = await db.from('intern_payments').update({ ...input, updated_at: now() })
    .eq('id', checkId(paymentId)).eq('intern_id', checkId(internId)).select('id').maybeSingle();
  check(error, 'Saving the payment');
  if (!data) throw new InternError('That payment isn’t here any more.', 404);
}

export async function deletePayment(db: SupabaseClient, internId: string, paymentId: string) {
  const { error } = await db.from('intern_payments').delete().eq('id', checkId(paymentId)).eq('intern_id', checkId(internId));
  check(error, 'Deleting the payment');
}

// ------------------------------------------------------------ agreements: filing

export async function getAgreement(db: SupabaseClient, internId: string, id: string): Promise<AgreementRecord> {
  const { data, error } = await db.from('intern_agreements').select('*').eq('id', checkId(id)).eq('intern_id', checkId(internId)).maybeSingle();
  check(error, 'Loading the agreement');
  if (!data) throw new InternError('That agreement isn’t here any more.', 404);
  return data as AgreementRecord;
}

export async function fileAgreement(db: SupabaseClient, internId: string, input: z.output<typeof filedSchema>): Promise<{ id: string }> {
  const intern = await getIntern(db, internId);
  const { data, error } = await db.from('intern_agreements').insert({
    ...input, guardian_consent: intern.is_minor && input.guardian_consent, for_minor: intern.is_minor, intern_id: internId,
  }).select('id').single();
  check(error, 'Saving the agreement');
  return { id: data!.id as string };
}

/** Signed online: the record of it can't be edited, only deleted. */
function assertNotSignedOnline(a: AgreementRecord) {
  if (a.signed_name) throw new InternError('This one was signed online, so its record can’t be changed.');
}

export async function updateFiled(db: SupabaseClient, internId: string, id: string, input: z.output<typeof filedSchema>) {
  const a = await getAgreement(db, internId, id);
  assertNotSignedOnline(a);
  if (a.status === 'draft' || a.status === 'cancelled') throw new InternError('Only a sent agreement can be marked signed.');
  const intern = await getIntern(db, internId);
  const { data, error } = await db.from('intern_agreements').update({
    status: input.status, date_sent: input.date_sent, date_signed: input.date_signed,
    guardian_consent: (a.for_minor || intern.is_minor) && input.guardian_consent,
    // One made from the template keeps its title: it's printed on the document.
    ...(a.generated ? {} : { agreement_type: input.agreement_type }),
    updated_at: now(),
  }).eq('id', id).is('signed_name', null).select('id').maybeSingle();
  check(error, 'Saving the agreement');
  if (!data) throw new InternError('It was just signed online. Reload to see it.', 409);
}

export async function deleteAgreement(db: SupabaseClient, internId: string, id: string) {
  await getAgreement(db, internId, id);
  await removeFolder(db, folderOf(internId, id));
  const { error } = await db.from('intern_agreements').delete().eq('id', id);
  check(error, 'Deleting the agreement');
}

// ------------------------------------------------------------ files

export const folderOf = (internId: string, agreementId: string) => `interns/${internId}/${agreementId}`;

async function removeFolder(db: SupabaseClient, folder: string) {
  for (;;) {
    const { data, error } = await db.storage.from(DOC_BUCKET).list(folder, { limit: 100 });
    if (error) throw new InternError('Couldn’t remove the files, so nothing was deleted. Please try again.', 500);
    if (!data?.length) return;
    const { data: gone, error: failed } = await db.storage.from(DOC_BUCKET).remove(data.map((f) => `${folder}/${f.name}`));
    if (failed || !gone?.length) throw new InternError('Couldn’t remove the files, so nothing was deleted. Please try again.', 500);
  }
}

export async function removeFile(db: SupabaseClient, path: string) {
  const { error } = await db.storage.from(DOC_BUCKET).remove([path]);
  if (error) console.error('[interns] a replaced file was not removed');
}

export async function storePdf(db: SupabaseClient, internId: string, agreementId: string, kind: 'agreement' | 'signed', pdf: Buffer): Promise<string> {
  const path = `${folderOf(internId, agreementId)}/${kind}-${crypto.randomUUID()}.pdf`;
  const { error } = await db.storage.from(DOC_BUCKET).upload(path, pdf, { contentType: 'application/pdf', cacheControl: '0' });
  if (error) throw new InternError('Couldn’t store the PDF. Please try again.', 500);
  return path;
}

/** A one-time link the browser uploads the signed copy to (private bucket). */
export async function startUpload(db: SupabaseClient, internId: string, id: string, file: { type: string; size: number }) {
  const a = await getAgreement(db, internId, id);
  assertNotSignedOnline(a);
  if (a.status === 'draft' || a.status === 'cancelled') throw new InternError('Send it before adding the signed copy.');
  const ext = FILE_TYPES[file.type];
  if (!ext) throw new InternError('Use a PDF, JPG, PNG or WebP file.');
  if (file.size > FILE_MAX) throw new InternError('Files can be up to 15 MB.');
  const path = `${folderOf(internId, id)}/upload-${crypto.randomUUID()}.${ext}`;
  const { data, error } = await db.storage.from(DOC_BUCKET).createSignedUploadUrl(path);
  if (error || !data) throw new InternError('Couldn’t start the upload. Please try again.', 500);
  return { signedUrl: data.signedUrl, path };
}

/** What the bytes really are, whatever the file is called. */
function sniff(b: Buffer): string | null {
  if (b.subarray(0, 1024).includes('%PDF-')) return 'application/pdf';
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (b.subarray(0, 4).toString('latin1') === 'RIFF' && b.subarray(8, 12).toString('latin1') === 'WEBP') return 'image/webp';
  return null;
}

/** After the upload: check where it landed and what it is, then file it. */
export async function attachUpload(db: SupabaseClient, internId: string, id: string, file: { path: string; name: string }) {
  const a = await getAgreement(db, internId, id);
  assertNotSignedOnline(a);
  const prefix = `${folderOf(internId, id)}/upload-`;
  if (!file.path.startsWith(prefix) || !/^[0-9a-f-]{36}\.(pdf|jpg|png|webp)$/.test(file.path.slice(prefix.length))) throw new InternError('That upload doesn’t belong here.');
  const { data: blob, error: missing } = await db.storage.from(DOC_BUCKET).download(file.path);
  if (missing || !blob) throw new InternError('The upload didn’t finish. Please try again.');
  const bytes = Buffer.from(await blob.arrayBuffer());
  const type = sniff(bytes);
  if (!type || FILE_TYPES[type] !== file.path.split('.').pop() || bytes.length > FILE_MAX) {
    await removeFile(db, file.path);
    throw new InternError('That file isn’t a PDF, JPG, PNG or WebP under 15 MB.');
  }
  const { data, error } = await db.from('intern_agreements').update({
    file_path: file.path, file_name: file.name.slice(0, 200), file_size: bytes.length, file_type: type, updated_at: now(),
  }).eq('id', id).is('signed_name', null).select('id').maybeSingle();
  check(error, 'Saving the file');
  if (!data) { await removeFile(db, file.path); throw new InternError('It was just signed online. Reload to see it.', 409); }
  if (a.file_path && a.file_path !== file.path) await removeFile(db, a.file_path);
}

/** A link to one file that stops working after five minutes. */
export async function fileLink(db: SupabaseClient, path: string): Promise<{ url: string }> {
  const { data, error } = await db.storage.from(DOC_BUCKET).createSignedUrl(path, 300);
  if (error || !data) throw new InternError('Couldn’t open the file. Please try again.', 500);
  return { url: data.signedUrl };
}

export const today = () => dallasDay();
