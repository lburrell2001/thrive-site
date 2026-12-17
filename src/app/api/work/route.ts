export const runtime = 'nodejs';

// Projects (the admin's Projects list and Home's Work in progress): every
// portal project with its client, progress (portal_projects.progress — the one
// bar the client sees), checklist, hours logged (089) and what needs doing.
// `in_work` marks work under way: a checklist, a social package or a paid
// invoice (by deal or name) — what Home lists.

import { NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/adminAuth';
import { hasStartingStats, type Metric } from '@/lib/projectWork';

export async function GET(req: Request) {
  const auth = await requireAdmin(req);
  if (!auth.ok) return auth.response;
  const db = auth.db;

  const [projects, tasks, accounts, paidInvoices, reports, log, contacts] = await Promise.all([
    db.from('portal_projects').select('id, name, client_id, kind, status, progress, archived, completed_at, created_at, crm_deal_id, portal_clients ( full_name, company_name )'),
    db.from('project_tasks').select('project_id, done_at'),
    db.from('project_social_accounts').select('project_id, metrics'),
    db.from('portal_invoices').select('client_id, project_name, crm_deal_id, status, deposit_paid_at'),
    db.from('project_reports').select('project_id, sent_at'),
    db.from('project_work_log').select('project_id, minutes, worked_on'),
    db.from('crm_contacts').select('id, portal_client_id').not('portal_client_id', 'is', null),
  ]);
  const ready = !tasks.error;
  const contactOf = new Map((contacts.data ?? []).map((c) => [c.portal_client_id as string, c.id as string]));
  const paid = (paidInvoices.data ?? []).filter((i) => i.status === 'paid' || i.deposit_paid_at);

  // Projects that reached completion (100% or the Completed stage) before that
  // finished them: stamp them now so they sit under Finished.
  const unstamped = (projects.data ?? []).filter((p) => !p.completed_at && ((p.progress ?? 0) >= 100 || p.status === 'completed'));
  if (unstamped.length) {
    const at = new Date().toISOString();
    const { error } = await db.from('portal_projects').update({ completed_at: at }).in('id', unstamped.map((p) => p.id));
    if (!error) for (const p of unstamped) p.completed_at = at;
  }

  const rows = (projects.data ?? []).map((p) => {
    const t = (tasks.data ?? []).filter((x) => x.project_id === p.id);
    const a = (accounts.data ?? []).filter((x) => x.project_id === p.id) as { metrics: Metric[] }[];
    const l = (log.data ?? []).filter((x) => x.project_id === p.id);
    const client = p.portal_clients as unknown as { full_name: string; company_name: string } | null;
    const paidCount = paid.filter((i) => i.client_id === p.client_id
      && ((p.crm_deal_id && i.crm_deal_id === p.crm_deal_id) || i.project_name?.trim().toLowerCase() === p.name.trim().toLowerCase())).length;
    return {
      id: p.id, name: p.name, client_id: p.client_id, client: client?.company_name || client?.full_name || 'Client',
      contact_id: contactOf.get(p.client_id) ?? null, deal_id: p.crm_deal_id ?? null,
      kind: p.kind, status: p.status, progress: p.progress ?? 0, archived: !!p.archived, completed_at: p.completed_at, created_at: p.created_at,
      done: t.filter((x) => x.done_at).length, total: t.length,
      social: p.kind === 'social', needs_start_stats: p.kind === 'social' && !hasStartingStats(a),
      report_sent_at: (reports.data ?? []).filter((r) => r.project_id === p.id).map((r) => r.sent_at).sort().pop() ?? null,
      paid_invoices: paidCount,
      minutes: l.reduce((s, x) => s + x.minutes, 0),
      last_worked_on: l.map((x) => x.worked_on).sort().pop() ?? null,
      in_work: t.length > 0 || a.length > 0 || paidCount > 0 || l.length > 0,
    };
  });
  rows.sort((x, y) => Number(!!x.completed_at) - Number(!!y.completed_at)
    || (y.last_worked_on ?? y.created_at).localeCompare(x.last_worked_on ?? x.created_at));
  return NextResponse.json({ ok: true, data: { ready, projects: rows } });
}
