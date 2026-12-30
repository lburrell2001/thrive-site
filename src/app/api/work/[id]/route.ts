export const runtime = 'nodejs';

// One project's work (migration 052): checklist, social accounts and stats,
// what was invoiced and paid, and the completion report.

import { NextResponse } from 'next/server';
import { z } from 'zod';
import { badRequest, requireAdmin } from '@/lib/adminAuth';
import { DEFAULT_METRICS, projectChecklistFromEstimate, projectChecklistFromInvoice, projectInvoices, setProjectProgress, syncProjectProgress, taskTitle } from '@/lib/projectWork';
import { LOG_FILE_MAX, LOG_FILE_TYPES, cleanUrl, type WorkLogAttachment } from '@/lib/workLog';
import { logFolder, removeLogFiles, signLogFiles } from '@/lib/workLogFiles';
import { DOC_BUCKET } from '@/lib/clientDocs';
import type { LineItem } from '@/lib/lineItems';
import { remainingCents } from '@/lib/invoiceDeposit';
import { sendCompletionReport } from '@/lib/completionReport';
import { sendWorkUpdate } from '@/lib/workUpdate';
import { planForContact, planForProject } from '@/lib/monthlyPlans';
import { isWebsite } from '@/lib/monthlyPlan';

const LOG_BASE = 'id, project_id, task_id, worked_on, minutes, description, shared, sent_at, created_at';
const LOG_COLS = `${LOG_BASE}, attachments, progress`;
const needs089 = (msg: string) => (/project_work_log/.test(msg) ? 'Run migration 089 in Supabase first.' : msg);

type Ctx = { params: Promise<{ id: string }> };

export async function GET(req: Request, { params }: Ctx) {
  const auth = await requireAdmin(req);
  if (!auth.ok) return auth.response;
  const { id } = await params;
  const db = auth.db;

  const { data: project } = await db.from('portal_projects').select('*').eq('id', id).maybeSingle();
  if (!project) return badRequest('Project not found', 404);
  const [client, tasks, accounts, reports, invoices, estimates, deal, user, log] = await Promise.all([
    db.from('portal_clients').select('id, full_name, company_name').eq('id', project.client_id).maybeSingle(),
    db.from('project_tasks').select('*').eq('project_id', id).order('position'),
    db.from('project_social_accounts').select('*').eq('project_id', id).order('position'),
    db.from('project_reports').select('id, sent_at, sent_to, data').eq('project_id', id).order('sent_at', { ascending: false }),
    projectInvoices(db, project),
    db.from('estimates').select('id, estimate_number, title, total_cents, status, accepted_at, line_items').eq('portal_client_id', project.client_id).order('created_at', { ascending: false }),
    project.crm_deal_id ? db.from('crm_deals').select('id, title, stage, closed_at, monthly_cents').eq('id', project.crm_deal_id).maybeSingle() : Promise.resolve({ data: null }),
    db.auth.admin.getUserById(project.client_id),
    // Before 089 there's no table: the log is just empty.
    db.from('project_work_log').select(LOG_COLS).eq('project_id', id).order('worked_on', { ascending: false }).order('created_at')
      // Before 092: no pictures, links or progress yet.
      .then((r) => (r.error ? db.from('project_work_log').select(LOG_BASE).eq('project_id', id).order('worked_on', { ascending: false }).order('created_at') : r)),
  ]);
  const taskEstimateIds = new Set((tasks.data ?? []).map((t) => t.estimate_id).filter(Boolean));
  // Monthly (105): the plan a monthly project is for, or whether a website client has one yet.
  const care = project.kind === 'care';
  const { data: person } = care ? { data: null } : await db.from('crm_contacts').select('id').eq('portal_client_id', project.client_id).maybeSingle();
  const plan = care ? await planForProject(db, id) : person ? await planForContact(db, person.id) : null;
  const website = !care && project.kind !== 'social' && isWebsite([project.name, deal.data?.title], [
    ...invoices.flatMap((i) => (Array.isArray(i.line_items) ? i.line_items as LineItem[] : [])),
    ...(estimates.data ?? []).filter((e) => taskEstimateIds.has(e.id)).flatMap((e) => (Array.isArray(e.line_items) ? e.line_items as LineItem[] : [])),
  ]);
  const started = (estimates.data ?? []).filter((e) => taskEstimateIds.has(e.id)).map((e) => e.accepted_at).filter(Boolean).sort()[0] ?? project.created_at;

  return NextResponse.json({
    ok: true,
    data: {
      project,
      client: { ...(client.data ?? {}), email: user.data.user?.email ?? null },
      tasks: tasks.data ?? [],
      accounts: accounts.data ?? [],
      reports: (reports.data ?? []).map(({ data, ...r }) => ({ ...r, invoice_id: (data as { invoice_id?: string } | null)?.invoice_id ?? null })),
      invoices: invoices.map((inv) => {
        const lines = (Array.isArray(inv.line_items) ? inv.line_items as LineItem[] : []).filter((l) => l.amount_cents >= 0);
        return {
          id: inv.id, invoice_number: inv.invoice_number, amount_cents: inv.amount_cents, status: inv.status,
          paid_cents: inv.amount_cents - remainingCents(inv), lines: lines.length, project_name: inv.project_name,
          invoice_date: inv.invoice_date,
          // What the report for this invoice lists. Older invoices have no lines: the project name is the one item.
          items: lines.length ? lines.map((l) => taskTitle(l.name)) : [taskTitle(inv.project_name || 'Project work')],
        };
      }),
      estimates: (estimates.data ?? []).map(({ line_items, ...e }) => ({ ...e, lines: Array.isArray(line_items) ? line_items.length : 0 })),
      deal: deal.data,
      plan, website, contact_id: person?.id ?? null,
      started_at: started,
      log: log.error ? [] : await signLogFiles(db, (log.data ?? []) as { attachments?: WorkLogAttachment[] }[]),
      log_ready: !log.error,
    },
  });
}

const attachment = z.discriminatedUnion('type', [
  z.object({ type: z.literal('link'), url: z.string().max(2000), label: z.string().trim().max(120).default('') }),
  z.object({ type: z.literal('file'), path: z.string().max(500), name: z.string().max(200), size: z.number().int().min(0).max(LOG_FILE_MAX), mime: z.string().max(100) }),
]);
const progress = z.number().int().min(0).max(100);
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Pick the day');
const metric = z.object({ key: z.string().max(60), label: z.string().trim().min(1).max(80), unit: z.enum(['', '%']).optional(), start: z.number().nullable(), end: z.number().nullable() });
const action = z.discriminatedUnion('action', [
  z.object({ action: z.literal('add_task'), title: z.string().trim().min(1).max(200), description: z.string().max(2000).default('') }),
  z.object({ action: z.literal('update_task'), task_id: z.string().uuid(), title: z.string().trim().min(1).max(200).optional(), description: z.string().max(2000).optional(), done: z.boolean().optional() }),
  z.object({ action: z.literal('delete_task'), task_id: z.string().uuid() }),
  z.object({ action: z.literal('reorder_tasks'), ids: z.array(z.string().uuid()).max(500) }),
  z.object({ action: z.literal('from_estimate'), estimate_id: z.string().uuid() }),
  z.object({ action: z.literal('from_invoice'), invoice_id: z.string().uuid() }),
  z.object({ action: z.literal('set_social'), social: z.boolean() }),
  z.object({ action: z.literal('add_account') }),
  z.object({
    action: z.literal('save_account'), account_id: z.string().uuid(), platform: z.string().max(40), handle: z.string().max(120),
    metrics: z.array(metric).max(30), start_captured_on: z.string().nullable(), end_captured_on: z.string().nullable(),
  }),
  z.object({ action: z.literal('delete_account'), account_id: z.string().uuid() }),
  z.object({
    action: z.literal('add_log'), worked_on: day, minutes: z.number().int().min(1).max(1440),
    description: z.string().trim().min(1, 'Say what you worked on').max(2000), task_id: z.string().uuid().nullable().default(null),
    shared: z.boolean().default(true), done: z.boolean().default(false),
    attachments: z.array(attachment).max(20).default([]), progress: progress.nullable().default(null),
    /** Checklist items this work finished: ticked off with it. */
    done_task_ids: z.array(z.string().uuid()).max(100).default([]),
  }),
  z.object({
    action: z.literal('update_log'), log_id: z.string().uuid(), worked_on: day.optional(), minutes: z.number().int().min(1).max(1440).optional(),
    description: z.string().trim().min(1, 'Say what you worked on').max(2000).optional(), task_id: z.string().uuid().nullable().optional(),
    shared: z.boolean().optional(), attachments: z.array(attachment).max(20).optional(),
  }),
  z.object({ action: z.literal('delete_log'), log_id: z.string().uuid() }),
  z.object({ action: z.literal('log_upload_url'), name: z.string().trim().min(1).max(200), mime: z.string().max(100), size: z.number().int().min(1) }),
  z.object({ action: z.literal('set_progress'), progress }),
  z.object({ action: z.literal('send_update'), note: z.string().max(2000).optional() }),
  z.object({
    action: z.literal('send_report'), email: z.string().trim().email('Enter their email'), note: z.string().max(4000).optional(),
    pdf: z.string().min(100).max(4_000_000), data: z.record(z.string(), z.unknown()), close_deal: z.boolean().default(true),
    invoice_id: z.string().uuid().nullable().default(null),
  }),
]);

export async function POST(req: Request, { params }: Ctx) {
  const auth = await requireAdmin(req);
  if (!auth.ok) return auth.response;
  const { id } = await params;
  const db = auth.db;
  const parsed = action.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return badRequest(parsed.error.issues[0]?.message ?? 'Invalid request');
  const body = parsed.data;
  const { data: project } = await db.from('portal_projects').select('id, name, client_id, crm_deal_id').eq('id', id).maybeSingle();
  if (!project) return badRequest('Project not found', 404);
  const ok = (data: unknown = null) => NextResponse.json({ ok: true, data });

  switch (body.action) {
    case 'add_task': {
      const { data: last } = await db.from('project_tasks').select('position').eq('project_id', id).order('position', { ascending: false }).limit(1).maybeSingle();
      const { error } = await db.from('project_tasks').insert({ project_id: id, title: body.title, description: body.description, position: (last?.position ?? -1) + 1 });
      if (error) return badRequest(/project_tasks/.test(error.message) ? 'Run migration 052 in Supabase first.' : error.message);
      return ok({ progress: await syncProjectProgress(db, id) });
    }
    case 'update_task': {
      const patch: Record<string, unknown> = {};
      if (body.title !== undefined) patch.title = body.title;
      if (body.description !== undefined) patch.description = body.description;
      if (body.done !== undefined) patch.done_at = body.done ? new Date().toISOString() : null;
      const { error } = await db.from('project_tasks').update(patch).eq('id', body.task_id).eq('project_id', id);
      if (error) return badRequest(error.message);
      return ok({ progress: await syncProjectProgress(db, id, body.done === false ? 'lower' : 'raise') });
    }
    case 'delete_task': {
      const { error } = await db.from('project_tasks').delete().eq('id', body.task_id).eq('project_id', id);
      if (error) return badRequest(error.message);
      return ok({ progress: await syncProjectProgress(db, id) });
    }
    case 'reorder_tasks': {
      await Promise.all(body.ids.map((tid, i) => db.from('project_tasks').update({ position: i }).eq('id', tid).eq('project_id', id)));
      return ok();
    }
    case 'from_estimate': {
      await projectChecklistFromEstimate(db, body.estimate_id, id);
      return ok({ progress: await syncProjectProgress(db, id) });
    }
    case 'from_invoice': {
      const { data: inv } = await db.from('portal_invoices').select('client_id').eq('id', body.invoice_id).maybeSingle();
      if (!inv || inv.client_id !== project.client_id) return badRequest('That invoice isn’t this client’s');
      await projectChecklistFromInvoice(db, body.invoice_id, { projectId: id, onlyIfEmpty: false });
      return ok({ progress: await syncProjectProgress(db, id) });
    }
    case 'set_social': {
      await db.from('portal_projects').update({ kind: body.social ? 'social' : null }).eq('id', id);
      if (body.social) {
        const { count } = await db.from('project_social_accounts').select('id', { count: 'exact', head: true }).eq('project_id', id);
        if (!count) await db.from('project_social_accounts').insert({ project_id: id, metrics: DEFAULT_METRICS, position: 0 });
      }
      return ok();
    }
    case 'add_account': {
      const { count } = await db.from('project_social_accounts').select('id', { count: 'exact', head: true }).eq('project_id', id);
      const { error } = await db.from('project_social_accounts').insert({ project_id: id, metrics: DEFAULT_METRICS, position: count ?? 0 });
      if (error) return badRequest(error.message);
      return ok();
    }
    case 'save_account': {
      const { error } = await db.from('project_social_accounts').update({
        platform: body.platform, handle: body.handle.replace(/^@/, ''), metrics: body.metrics,
        start_captured_on: body.start_captured_on || null, end_captured_on: body.end_captured_on || null,
      }).eq('id', body.account_id).eq('project_id', id);
      if (error) return badRequest(error.message);
      return ok();
    }
    case 'delete_account': {
      await db.from('project_social_accounts').delete().eq('id', body.account_id).eq('project_id', id);
      return ok();
    }
    case 'add_log': {
      if (body.task_id) {
        const { data: task } = await db.from('project_tasks').select('id').eq('id', body.task_id).eq('project_id', id).maybeSingle();
        if (!task) return badRequest('That checklist item isn’t on this project');
      }
      const attachments = checkAttachments(body.attachments, project);
      if (typeof attachments === 'string') return badRequest(attachments);
      const extra = attachments.length || body.progress !== null ? { attachments, progress: body.progress } : {};
      const { error } = await db.from('project_work_log').insert({
        project_id: id, client_id: project.client_id, task_id: body.task_id, worked_on: body.worked_on,
        minutes: body.minutes, description: body.description, shared: body.shared, ...extra,
      });
      if (error) return badRequest(/attachments|progress/.test(error.message) ? 'Run migration 092 in Supabase to add pictures, links and progress.' : needs089(error.message));
      // "Finished today": tick those checklist items too.
      const finished = [...new Set([...body.done_task_ids, ...(body.task_id && body.done ? [body.task_id] : [])])];
      if (finished.length) {
        await db.from('project_tasks').update({ done_at: new Date().toISOString() }).in('id', finished).eq('project_id', id).is('done_at', null);
        await syncProjectProgress(db, id);
      }
      // "Move the progress bar to": wins over the checklist.
      if (body.progress !== null) await setProjectProgress(db, id, body.progress);
      return ok();
    }
    case 'update_log': {
      const patch: Record<string, unknown> = { updated_at: new Date().toISOString() };
      if (body.worked_on !== undefined) patch.worked_on = body.worked_on;
      if (body.minutes !== undefined) patch.minutes = body.minutes;
      if (body.description !== undefined) patch.description = body.description;
      if (body.task_id !== undefined) patch.task_id = body.task_id;
      if (body.shared !== undefined) patch.shared = body.shared;
      let dropped: WorkLogAttachment[] = [];
      if (body.attachments !== undefined) {
        const attachments = checkAttachments(body.attachments, project);
        if (typeof attachments === 'string') return badRequest(attachments);
        patch.attachments = attachments;
        const { data: before } = await db.from('project_work_log').select('attachments').eq('id', body.log_id).eq('project_id', id).maybeSingle();
        const keep = new Set(attachments.flatMap((a) => (a.type === 'file' ? [a.path] : [])));
        dropped = ((before?.attachments ?? []) as WorkLogAttachment[]).filter((a) => a.type === 'file' && !keep.has(a.path));
      }
      const { error } = await db.from('project_work_log').update(patch).eq('id', body.log_id).eq('project_id', id);
      if (error) return badRequest(/attachments|progress/.test(error.message) ? 'Run migration 092 in Supabase to add pictures, links and progress.' : needs089(error.message));
      await removeLogFiles(db, dropped);
      return ok();
    }
    case 'delete_log': {
      const { data: gone } = await db.from('project_work_log').select('attachments').eq('id', body.log_id).eq('project_id', id).maybeSingle();
      if (gone?.attachments) await removeLogFiles(db, gone.attachments as WorkLogAttachment[]);
      const { error } = await db.from('project_work_log').delete().eq('id', body.log_id).eq('project_id', id);
      if (error) return badRequest(needs089(error.message));
      return ok();
    }
    case 'log_upload_url': {
      const ext = LOG_FILE_TYPES[body.mime];
      if (!ext) return badRequest('Pictures (PNG, JPG, WebP, GIF) and PDFs only');
      if (body.size > LOG_FILE_MAX) return badRequest('That file is over 15 MB');
      const safe = body.name.replace(/\.[^.]+$/, '').replace(/[^\w-]+/g, '-').slice(0, 60) || 'file';
      const path = `${logFolder(project.client_id, id)}${crypto.randomUUID()}-${safe}.${ext}`;
      const { data, error } = await db.storage.from(DOC_BUCKET).createSignedUploadUrl(path);
      if (error || !data) return badRequest(error?.message ?? 'Could not start the upload');
      return ok({ signedUrl: data.signedUrl, path });
    }
    case 'set_progress': {
      await setProjectProgress(db, id, body.progress);
      return ok({ progress: body.progress });
    }
    case 'send_update': {
      const sent = await sendWorkUpdate(db, id, { note: body.note });
      if (!sent.ok) return badRequest(sent.error);
      return ok({ to: sent.to, sent: sent.sent });
    }
    case 'send_report': {
      const sent = await sendCompletionReport(db, id, { email: body.email, note: body.note, pdf: body.pdf, data: body.data, closeDeal: body.close_deal, invoiceId: body.invoice_id });
      if (!sent.ok) return badRequest(sent.error);
      return ok({ to: body.email, completed: sent.completed });
    }
  }
}

/** Links must be web addresses; files must sit in this project's work log folder. */
function checkAttachments(list: z.infer<typeof attachment>[], project: { id: string; client_id: string }): WorkLogAttachment[] | string {
  const folder = logFolder(project.client_id, project.id);
  const out: WorkLogAttachment[] = [];
  for (const a of list) {
    if (a.type === 'link') {
      const url = cleanUrl(a.url);
      if (!url) return `“${a.url}” isn’t a web address`;
      out.push({ type: 'link', url, label: a.label });
    } else {
      if (!a.path.startsWith(folder) || a.path.includes('..')) return 'That file isn’t from this project';
      out.push({ type: 'file', path: a.path, name: a.name, size: a.size, mime: a.mime });
    }
  }
  return out;
}
