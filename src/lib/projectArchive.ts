// Archiving a project archives it everywhere (096), keeping every record:
// - the project: archived (Projects → Archived; the client sees it under Archived),
// - its deal closes (reason 'archived', off the pipeline) unless another active
//   project is filed under it,
// - its active recurring invoices pause,
// - its open questionnaires, file requests, palettes and content leave Home's
//   lists and the client's to-dos (read-time: archivedProjectIds()),
// - its OneDrive content moves to Thrive Content/<client>/<project>/Archive.
// Unpaid invoices stay open: money owed isn't forgotten by archiving.
// Restore undoes each of these from archived_state.

import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import { archiveProjectContent, restoreProjectContent, type MovedItem } from './clientContentRepo';

export type ArchiveState = {
  at: string;
  status?: string | null;
  deal?: { id: string; closed_at: string | null; closed_reason: string | null } | null;
  paused?: string[];
  moved?: MovedItem[];
};

export type ArchiveResult = { dealClosed: boolean; paused: number; moved: number; unpaid: number; saved: boolean };

const missingCols = (e: { message?: string } | null) => Boolean(e && /archived_(at|state)/.test(e.message ?? ''));

/** Ids of archived projects (to leave their open items off lists). */
export async function archivedProjectIds(db: SupabaseClient, clientId?: string): Promise<Set<string>> {
  let q = db.from('portal_projects').select('id').eq('archived', true);
  if (clientId) q = q.eq('client_id', clientId);
  const { data } = await q;
  return new Set((data ?? []).map((r) => r.id as string));
}

/** Leave out rows filed under an archived project. */
export async function withoutArchived<T extends { project_id?: string | null }>(db: SupabaseClient, rows: T[], clientId?: string): Promise<T[]> {
  if (!rows.some((r) => r.project_id)) return rows;
  const gone = await archivedProjectIds(db, clientId);
  return gone.size ? rows.filter((r) => !r.project_id || !gone.has(r.project_id)) : rows;
}

export async function archiveProject(db: SupabaseClient, id: string): Promise<ArchiveResult> {
  const { data: p, error } = await db.from('portal_projects').select('id, client_id, name, status, archived, crm_deal_id').eq('id', id).maybeSingle();
  if (error || !p) throw new Error(error?.message ?? 'Project not found');
  const state: ArchiveState = { at: new Date().toISOString(), status: p.status, deal: null, paused: [], moved: [] };

  // Before 096 there's nowhere to remember what archiving changed, so Restore
  // couldn't undo it: archive just the project, as before.
  const probe = await db.from('portal_projects').select('archived_state').eq('id', id).maybeSingle();
  if (missingCols(probe.error)) {
    const { error: e } = await db.from('portal_projects').update({ archived: true }).eq('id', id);
    if (e) throw new Error(e.message);
    return { dealClosed: false, paused: 0, moved: 0, unpaid: 0, saved: false };
  }

  // The deal: off the pipeline, unless other work under it is still going.
  if (p.crm_deal_id) {
    const [{ data: deal }, { data: others }] = await Promise.all([
      db.from('crm_deals').select('id, stage, closed_at, closed_reason').eq('id', p.crm_deal_id).maybeSingle(),
      db.from('portal_projects').select('id').eq('crm_deal_id', p.crm_deal_id).neq('id', id).eq('archived', false),
    ]);
    if (deal && !deal.closed_at && deal.stage !== 'lost' && !others?.length) {
      const { error: e } = await db.from('crm_deals').update({ closed_at: state.at, closed_reason: 'archived' }).eq('id', deal.id);
      if (!e) state.deal = { id: deal.id, closed_at: null, closed_reason: null };
    }
  }

  // Recurring invoices for it: paused (Restore starts them again).
  const { data: subs } = await db.from('portal_invoice_subscriptions').select('id').eq('client_id', p.client_id).eq('project_name', p.name).eq('status', 'active');
  if (subs?.length) {
    const ids = subs.map((s) => s.id as string);
    const { error: e } = await db.from('portal_invoice_subscriptions').update({ status: 'paused' }).in('id', ids);
    if (!e) state.paused = ids;
  }

  // OneDrive: into <client>/<project>/Archive.
  state.moved = await archiveProjectContent(db, p.client_id, p.id, p.name).catch((e) => { console.error('[archive] content', e); return []; });

  let saved = true;
  const up = await db.from('portal_projects').update({ archived: true, archived_at: state.at, archived_state: state }).eq('id', id);
  if (up.error) {
    if (!missingCols(up.error)) throw new Error(up.error.message);
    saved = false; // before 096: archived, but Restore can't undo the rest
    const again = await db.from('portal_projects').update({ archived: true }).eq('id', id);
    if (again.error) throw new Error(again.error.message);
  }

  const { data: unpaid } = await db.from('portal_invoices').select('id').eq('client_id', p.client_id).eq('project_name', p.name).neq('status', 'paid');
  await db.from('portal_activity').insert({ client_id: p.client_id, text: `Project "${p.name}" archived`, dot_color: '#808080', project_name: p.name }).then(() => undefined, () => undefined);
  return { dealClosed: Boolean(state.deal), paused: state.paused?.length ?? 0, moved: state.moved?.length ?? 0, unpaid: unpaid?.length ?? 0, saved };
}

export async function restoreProject(db: SupabaseClient, id: string): Promise<{ dealReopened: boolean; resumed: number; moved: number }> {
  let row = await db.from('portal_projects').select('id, client_id, name, archived_state').eq('id', id).maybeSingle();
  if (row.error && missingCols(row.error)) row = await db.from('portal_projects').select('id, client_id, name').eq('id', id).maybeSingle() as typeof row;
  const p = row.data as { id: string; client_id: string; name: string; archived_state?: ArchiveState | null } | null;
  if (!p) throw new Error('Project not found');
  const state = p.archived_state ?? null;

  let dealReopened = false;
  if (state?.deal) {
    const { data: deal } = await db.from('crm_deals').select('closed_reason').eq('id', state.deal.id).maybeSingle();
    if (deal?.closed_reason === 'archived') {
      const { error } = await db.from('crm_deals').update({ closed_at: null, closed_reason: null }).eq('id', state.deal.id);
      dealReopened = !error;
    }
  }
  let resumed = 0;
  if (state?.paused?.length) {
    const { data } = await db.from('portal_invoice_subscriptions').update({ status: 'active' }).in('id', state.paused).eq('status', 'paused').select('id');
    resumed = data?.length ?? 0;
  }
  const moved = await restoreProjectContent(db, state?.moved ?? []).catch(() => 0);

  const update: Record<string, unknown> = { archived: false, archived_at: null, archived_state: null };
  if (state?.status) update.status = state.status;
  const up = await db.from('portal_projects').update(update).eq('id', id);
  if (up.error) {
    if (!missingCols(up.error)) throw new Error(up.error.message);
    await db.from('portal_projects').update({ archived: false }).eq('id', id);
  }
  await db.from('portal_activity').insert({ client_id: p.client_id, text: `Project "${p.name}" restored`, dot_color: '#3943b7', project_name: p.name }).then(() => undefined, () => undefined);
  return { dealReopened, resumed, moved };
}

// ------------------------------------------------------------ deleting a project

export type DeleteResult = { removed: number; keptPaid: number; dealClosed: boolean; movedFiles: number };

const same = (a: string | null | undefined, b: string) => (a ?? '').trim().toLowerCase() === b.trim().toLowerCase();

/**
 * Deletes a project and everything filed under it, so nothing of it is left
 * anywhere: questionnaires (and their uploads), file requests (and files),
 * palettes, content posts and clips (their OneDrive files are kept, moved to
 * <project>/Archive), uploaded proposals, milestones, requests, files and
 * drafts, activity, recurring invoices, unpaid invoices, and (by cascade) the
 * checklist, work log and reports. Paid or part-paid invoices are kept as
 * payment records. Its deal closes if no other project is under it.
 */
export async function deleteProject(db: SupabaseClient, id: string): Promise<DeleteResult> {
  const { data: p, error } = await db.from('portal_projects').select('id, client_id, name, crm_deal_id').eq('id', id).maybeSingle();
  if (error || !p) throw new Error(error?.message ?? 'Project not found');
  const { unassign } = await import('./questionnaireRepo');
  const { deleteAssetRequest } = await import('./assetRequestRepo');
  const { removeDoc, DOC_BUCKET } = await import('./clientDocs');
  let removed = 0;
  const count = (n: number | null | undefined) => { removed += n ?? 0; };
  const ids = async (table: string) => {
    const { data } = await db.from(table).select('id').eq('project_id', id);
    return (data ?? []).map((r) => r.id as string);
  };

  // OneDrive files stay, out of the way.
  const movedFiles = await archiveProjectContent(db, p.client_id, p.id, p.name).then((m) => m.length).catch(() => 0);

  for (const qid of await ids('client_questionnaires')) { await unassign(db, qid).then(() => count(1), (e) => console.error('[delete project] questionnaire', e)); }
  for (const rid of await ids('asset_requests')) { await deleteAssetRequest(db, rid).then(() => count(1), (e) => console.error('[delete project] file request', e)); }
  for (const table of ['color_palettes', 'content_posts', 'content_uploads']) {
    const { count: n } = await db.from(table).delete({ count: 'exact' }).eq('project_id', id);
    count(n);
  }
  const { data: proposals } = await db.from('portal_proposals').select('id, file_url, signed_file_url').eq('project_id', id);
  for (const pr of proposals ?? []) {
    await db.from('portal_proposals').delete().eq('id', pr.id);
    await removeDoc(db, pr.file_url).catch(() => undefined);
    if (pr.signed_file_url) await removeDoc(db, pr.signed_file_url).catch(() => undefined);
    count(1);
  }

  // Filed by the project's name.
  const byName = async (table: string, cols: string) => {
    const { data } = await db.from(table).select(cols).eq('client_id', p.client_id);
    return ((data ?? []) as unknown as Record<string, unknown>[]).filter((r) => same(r.project_name as string, p.name));
  };
  let files = await byName('portal_files', 'id, project_name, file_url, preview_path');
  if (!files.length) files = await byName('portal_files', 'id, project_name, file_url'); // before 073
  for (const f of files) {
    await db.from('portal_files').delete().eq('id', f.id as string);
    await removeDoc(db, f.file_url as string).catch(() => undefined);
    if (f.preview_path) await db.storage.from(DOC_BUCKET).remove([f.preview_path as string]);
    count(1);
  }
  for (const table of ['portal_milestones', 'portal_requests', 'portal_activity', 'portal_invoice_subscriptions']) {
    const rows = await byName(table, 'id, project_name');
    if (rows.length) { await db.from(table).delete().in('id', rows.map((r) => r.id as string)); count(rows.length); }
  }

  // Invoices: unpaid ones go; anything paid stays as the record of the payment.
  const invoices = await byName('portal_invoices', 'id, project_name, status, deposit_paid_at, installments');
  const paidSome = (i: Record<string, unknown>) => i.status === 'paid' || Boolean(i.deposit_paid_at)
    || (Array.isArray(i.installments) && (i.installments as { paid_at?: string | null }[]).some((x) => x?.paid_at));
  const drop = invoices.filter((i) => !paidSome(i));
  if (drop.length) { await db.from('portal_invoices').delete().in('id', drop.map((i) => i.id as string)); count(drop.length); }
  const keptPaid = invoices.length - drop.length;

  // Work log pictures.
  const folder = `work-log/${p.client_id}/${p.id}`;
  const { data: logFiles } = await db.storage.from(DOC_BUCKET).list(folder, { limit: 1000 });
  if (logFiles?.length) await db.storage.from(DOC_BUCKET).remove(logFiles.map((f) => `${folder}/${f.name}`));

  // The deal: off the pipeline unless other work is under it.
  let dealClosed = false;
  if (p.crm_deal_id) {
    const [{ data: deal }, { data: others }] = await Promise.all([
      db.from('crm_deals').select('id, closed_at').eq('id', p.crm_deal_id).maybeSingle(),
      db.from('portal_projects').select('id').eq('crm_deal_id', p.crm_deal_id).neq('id', id),
    ]);
    if (deal && !deal.closed_at && !others?.length) {
      const { error: e } = await db.from('crm_deals').update({ closed_at: new Date().toISOString(), closed_reason: 'deleted' }).eq('id', deal.id);
      dealClosed = !e;
    }
  }

  const { error: delErr } = await db.from('portal_projects').delete().eq('id', id);
  if (delErr) throw new Error(delErr.message);
  return { removed, keptPaid, dealClosed, movedFiles };
}
