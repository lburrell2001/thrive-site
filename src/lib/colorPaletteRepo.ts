// Color palettes (migration 088): every read and write. Lauren asks a client
// for a palette or sends hers for approval from the Client tab (emailed +
// texted to the client); the client answers at /portal/colors — approve,
// decline with a reason, or send their own (from hers or from scratch) — and
// Lauren is told. RLS on, no policies: only these server functions read it.

import 'server-only';
import { archivedProjectIds, withoutArchived } from './projectArchive';
import type { SupabaseClient } from '@supabase/supabase-js';
import { deliver, portalContact } from './clientNotify';
import { tellLauren } from './agencyNotify';
import { SITE_URL } from './seo';
import {
  cleanSwatches, isFinal, paletteText,
  type ColorPalette, type PaletteKind, type PaletteRound, type PaletteStatus, type Swatch,
} from './colorPalettes';

export class PaletteError extends Error {
  constructor(message: string, readonly status = 400) { super(message); }
}

const COLS = 'id, client_id, project_id, kind, title, note, colors, client_colors, client_note, decline_reason, status, history, responded_at, created_at, updated_at';
type Row = Omit<ColorPalette, 'project_name' | 'colors' | 'client_colors' | 'history'> & { colors: unknown; client_colors: unknown; history: unknown };

const MIGRATION = 'Run migration 088 to turn on color palettes.';
function missingTable(e: { message?: string; code?: string } | null) {
  return Boolean(e && (e.code === '42P01' || e.code === 'PGRST205' || /color_palettes/.test(e.message ?? '') && /exist|schema cache/.test(e.message ?? '')));
}

const historyOf = (v: unknown): PaletteRound[] => (Array.isArray(v) ? v.filter((x) => x && typeof x === 'object').map((x) => ({ ...(x as PaletteRound), colors: cleanSwatches((x as PaletteRound).colors) })) : []);

async function hydrate(db: SupabaseClient, rows: Row[]): Promise<ColorPalette[]> {
  const projectIds = [...new Set(rows.map((r) => r.project_id).filter((x): x is string => !!x))];
  const { data: projects } = projectIds.length
    ? await db.from('portal_projects').select('id, name').in('id', projectIds)
    : { data: [] as { id: string; name: string }[] };
  const names = new Map((projects ?? []).map((p) => [p.id, p.name]));
  return rows.map((r) => ({
    ...r,
    colors: cleanSwatches(r.colors),
    client_colors: cleanSwatches(r.client_colors),
    history: historyOf(r.history),
    project_name: r.project_id ? names.get(r.project_id) ?? null : null,
  }));
}

async function getRow(db: SupabaseClient, id: string): Promise<Row> {
  const { data, error } = await db.from('color_palettes').select(COLS).eq('id', id).maybeSingle();
  if (error) throw new PaletteError(missingTable(error) ? MIGRATION : error.message, 500);
  if (!data) throw new PaletteError('Palette not found', 404);
  return data as Row;
}

async function must(q: PromiseLike<{ error: { message: string } | null }>) {
  const { error } = await q;
  if (error) throw new PaletteError(error.message, 500);
}

const round = (by: PaletteRound['by'], action: PaletteRound['action'], colors: Swatch[], note: string | null): PaletteRound =>
  ({ at: new Date().toISOString(), by, action, colors, note });

function activity(db: SupabaseClient, clientId: string, text: string, color: string, project: string | null) {
  return db.from('portal_activity').insert({ client_id: clientId, text, dot_color: color, ...(project ? { project_name: project } : {}) })
    .then(() => undefined, () => undefined);
}

// ───────────────────────────────────────────────────────────── admin

export async function clientPalettes(db: SupabaseClient, clientId: string): Promise<ColorPalette[]> {
  const { data, error } = await db.from('color_palettes').select(COLS).eq('client_id', clientId).order('created_at', { ascending: false });
  if (error) throw new PaletteError(missingTable(error) ? MIGRATION : error.message, 500);
  return hydrate(db, (data ?? []) as Row[]);
}

/** Everything not final, for Home: the ones the client answered first. */
export async function waitingPalettes(db: SupabaseClient) {
  const { data, error } = await db.from('color_palettes').select(COLS).not('status', 'in', '(approved,accepted)').order('updated_at', { ascending: false }).limit(100);
  if (error) {
    if (missingTable(error)) return [];
    throw new PaletteError(error.message, 500);
  }
  const rows = await withoutArchived(db, (data ?? []) as Row[]);
  if (!rows.length) return [];
  const { data: clients } = await db.from('portal_clients').select('id, full_name, company_name').in('id', [...new Set(rows.map((r) => r.client_id))]);
  const who = new Map((clients ?? []).map((c) => [c.id, c]));
  return rows.map((r) => ({
    id: r.id, client_id: r.client_id, title: r.title, kind: r.kind, status: r.status, created_at: r.created_at, responded_at: r.responded_at,
    colors: cleanSwatches(r.status === 'submitted' ? r.client_colors : r.colors),
    client_name: who.get(r.client_id)?.full_name ?? null, company_name: who.get(r.client_id)?.company_name ?? null,
  })).sort((a, b) => Number(b.status !== 'open') - Number(a.status !== 'open'));
}

async function checkProject(db: SupabaseClient, clientId: string, projectId: string | null) {
  if (!projectId) return null;
  const { data } = await db.from('portal_projects').select('id, name').eq('id', projectId).eq('client_id', clientId).maybeSingle();
  if (!data) throw new PaletteError('That project isn’t theirs');
  return data.name as string;
}

export async function createPalette(db: SupabaseClient, input: {
  clientId: string; projectId: string | null; kind: PaletteKind; title: string; note: string | null; colors: Swatch[]; notify: boolean;
}) {
  const colors = cleanSwatches(input.colors);
  if (input.kind === 'proposal' && !colors.length) throw new PaletteError('Add at least one color to send for approval.');
  const { data: client } = await db.from('portal_clients').select('id').eq('id', input.clientId).maybeSingle();
  if (!client) throw new PaletteError('Client not found', 404);
  const projectName = await checkProject(db, input.clientId, input.projectId);
  const note = input.note?.trim() || null;
  const { data, error } = await db.from('color_palettes').insert({
    client_id: input.clientId, project_id: input.projectId, kind: input.kind, title: input.title.trim().slice(0, 160), note,
    colors: input.kind === 'proposal' ? colors : [],
    history: [round('admin', 'sent', input.kind === 'proposal' ? colors : [], note)],
  }).select(COLS).single();
  if (error || !data) throw new PaletteError(missingTable(error) ? MIGRATION : error?.message ?? 'Could not save', 500);
  await activity(db, input.clientId, input.kind === 'proposal' ? `Color palette sent for approval: ${data.title}` : `Color palette requested: ${data.title}`, '#9409ce', projectName);
  const notified = input.notify ? await notifyClient(db, data as Row, 'new') : null;
  return { id: data.id as string, notified };
}

async function notifyClient(db: SupabaseClient, row: Row, why: 'new' | 'revised' | 'accepted'): Promise<string> {
  const contact = await portalContact(db, row.client_id);
  if (!contact) return 'Not sent: client not found';
  const colors = cleanSwatches(row.colors);
  const url = `${SITE_URL}/portal/colors?p=${row.id}`;
  const msg = why === 'accepted'
    ? {
        subject: `Your color palette is set: ${row.title}`,
        eyebrow: 'Color palette',
        headline: 'I love the palette you made. We’re going with it.',
        detail: paletteText(cleanSwatches(row.client_colors)),
        ctaLabel: 'See your palette',
        sms: `Your ${row.title} color palette is set. We’re going with yours:`,
      }
    : row.kind === 'request' && why === 'new'
      ? {
          subject: `Pick your colors: ${row.title}`,
          eyebrow: 'Color palette',
          headline: 'I’d love to see the colors you have in mind.',
          detail: 'Open your client portal and build a palette with the color picker: add the colors you already use, ones you love, or start fresh. Name them if you like, then send it to me.',
          ctaLabel: 'Pick your colors',
          sms: `I’d love to see the colors you have in mind for ${row.title}. Build your palette in your client portal:`,
        }
      : {
          subject: `${why === 'revised' ? 'An updated' : 'A'} color palette for you: ${row.title}`,
          eyebrow: 'Color palette',
          headline: why === 'revised' ? 'Here’s the updated palette. Let me know what you think.' : 'Here’s the color palette I put together for you. Let me know what you think.',
          detail: [
            ...colors.map((c) => `• ${c.name ? `${c.name} ` : ''}${c.hex}`),
            '',
            'Approve it, tell me it’s not right, or make your own version with the color picker. You can start from mine or from scratch.',
          ].join('\n'),
          ctaLabel: 'See the palette',
          sms: `${why === 'revised' ? 'An updated' : 'A'} color palette for ${row.title} is waiting for you. Approve it or make your own in your client portal:`,
        };
  const report = await deliver(db, contact, { ...msg, note: why === 'accepted' ? null : row.note, ctaUrl: url }, { email: true, sms: true });
  const parts = [report.email.status === 'sent' ? `emailed ${report.email.to}` : null, report.sms.status === 'sent' ? 'texted' : null].filter(Boolean);
  return parts.length ? `Client ${parts.join(' and ')}` : `Not sent${report.email.error ? `: ${report.email.error}` : ''}`;
}

export type AdminAction =
  | { action: 'revise'; colors: Swatch[]; note?: string | null; notify?: boolean }
  | { action: 'accept'; notify?: boolean }
  | { action: 'reopen'; notify?: boolean }
  | { action: 'edit'; title?: string; projectId?: string | null };

export async function updatePalette(db: SupabaseClient, id: string, body: AdminAction) {
  const row = await getRow(db, id);
  const now = new Date().toISOString();
  const history = historyOf(row.history);
  switch (body.action) {
    case 'revise': {
      // A new version from Lauren (or her first one, on a request): waiting on them again.
      const colors = cleanSwatches(body.colors);
      if (!colors.length) throw new PaletteError('Add at least one color.');
      const note = body.note !== undefined ? body.note?.trim() || null : row.note;
      const next = {
        kind: 'proposal' as PaletteKind, colors, note, status: 'open' as PaletteStatus, decline_reason: null, updated_at: now,
        history: [...history, round('admin', 'sent', colors, note)],
      };
      await must(db.from('color_palettes').update(next).eq('id', id));
      await activity(db, row.client_id, `Updated color palette sent: ${row.title}`, '#9409ce', null);
      return { notified: body.notify === false ? null : await notifyClient(db, { ...row, ...next }, row.kind === 'request' && !cleanSwatches(row.colors).length ? 'new' : 'revised') };
    }
    case 'accept': {
      if (row.status !== 'submitted') throw new PaletteError('They haven’t sent a palette to accept.');
      const colors = cleanSwatches(row.client_colors);
      await must(db.from('color_palettes').update({ status: 'accepted', updated_at: now, history: [...history, round('admin', 'accepted', colors, null)] }).eq('id', id));
      await activity(db, row.client_id, `Color palette set: ${row.title}`, '#0cf574', null);
      return { notified: body.notify === false ? null : await notifyClient(db, row, 'accepted') };
    }
    case 'reopen': {
      await must(db.from('color_palettes').update({ status: 'open', updated_at: now, history: [...history, round('admin', 'reopened', cleanSwatches(row.colors), null)] }).eq('id', id));
      return { notified: body.notify ? await notifyClient(db, row, 'revised') : null };
    }
    case 'edit': {
      const patch: Record<string, unknown> = { updated_at: now };
      if (body.title !== undefined) {
        if (!body.title.trim()) throw new PaletteError('Give it a name');
        patch.title = body.title.trim().slice(0, 160);
      }
      if (body.projectId !== undefined) {
        await checkProject(db, row.client_id, body.projectId);
        patch.project_id = body.projectId;
      }
      await must(db.from('color_palettes').update(patch).eq('id', id));
      return { notified: null };
    }
  }
}

export async function deletePalette(db: SupabaseClient, id: string) {
  await getRow(db, id);
  await must(db.from('color_palettes').delete().eq('id', id));
}

// ───────────────────────────────────────────────────────────── client

export async function myPalettes(db: SupabaseClient, clientId: string): Promise<ColorPalette[]> {
  const { data, error } = await db.from('color_palettes').select(COLS).eq('client_id', clientId).order('created_at', { ascending: false });
  if (error) {
    if (missingTable(error)) return [];
    throw new PaletteError(error.message, 500);
  }
  // Open ones under an archived project aren't waiting on them any more.
  const gone = await archivedProjectIds(db, clientId);
  return hydrate(db, ((data ?? []) as Row[]).filter((r) => ['approved', 'accepted', 'declined'].includes(r.status) || !r.project_id || !gone.has(r.project_id)));
}

export type ClientAction =
  | { action: 'approve' }
  | { action: 'decline'; reason: string }
  | { action: 'submit'; colors: Swatch[]; note?: string | null };

export async function respondToPalette(db: SupabaseClient, clientId: string, id: string, body: ClientAction) {
  const row = await getRow(db, id).catch(() => null);
  if (!row || row.client_id !== clientId) throw new PaletteError('Not found', 404);
  if (isFinal(row.status)) throw new PaletteError('This palette is already set. Want a change? Use the ? button and tell me.', 409);
  const now = new Date().toISOString();
  const history = historyOf(row.history);
  const lauren = cleanSwatches(row.colors);

  let patch: Record<string, unknown>;
  let subject: string;
  let detail: string;
  switch (body.action) {
    case 'approve':
      if (!lauren.length) throw new PaletteError('There’s no palette to approve yet. Make your own instead.');
      patch = { status: 'approved', responded_at: now, decline_reason: null, history: [...history, round('client', 'approved', lauren, null)] };
      subject = 'approved the color palette';
      detail = `Approved: ${paletteText(lauren)}`;
      break;
    case 'decline': {
      const reason = body.reason.trim().slice(0, 2000);
      if (!reason) throw new PaletteError('Tell me a little about what isn’t right, so I can fix it.');
      if (!lauren.length) throw new PaletteError('There’s nothing to decline yet.');
      patch = { status: 'declined', responded_at: now, decline_reason: reason, history: [...history, round('client', 'declined', lauren, reason)] };
      subject = 'declined the color palette';
      detail = `Palette: ${paletteText(lauren)}\n\nWhy: “${reason}”`;
      break;
    }
    case 'submit': {
      const colors = cleanSwatches(body.colors);
      if (!colors.length) throw new PaletteError('Add at least one color first.');
      const note = body.note?.trim().slice(0, 2000) || null;
      patch = { status: 'submitted', responded_at: now, client_colors: colors, client_note: note, decline_reason: null, history: [...history, round('client', 'submitted', colors, note)] };
      subject = lauren.length ? 'sent their own version of the color palette' : 'sent their color palette';
      detail = `Their palette: ${paletteText(colors)}${note ? `\n\nTheir note: “${note}”` : ''}${lauren.length ? `\n\nYours was: ${paletteText(lauren)}` : ''}`;
      break;
    }
  }
  await must(db.from('color_palettes').update({ ...patch, updated_at: now }).eq('id', id));

  const { data: client } = await db.from('portal_clients').select('full_name, company_name').eq('id', clientId).maybeSingle();
  const name = client?.company_name || client?.full_name || 'A client';
  const projectName = row.project_id ? (await db.from('portal_projects').select('name').eq('id', row.project_id).maybeSingle()).data?.name ?? null : null;
  const verb = body.action === 'approve' ? 'Approved' : body.action === 'decline' ? 'Declined' : 'Sent';
  await activity(db, clientId, `${verb} color palette: ${row.title}`, body.action === 'decline' ? '#e50586' : '#0cf574', projectName);
  const link = `${SITE_URL}/admin/crm/contacts?view=client&client=${clientId}`;
  await tellLauren(
    `${name} ${subject}: ${row.title}`,
    `${client?.full_name || name}${client?.company_name ? ` (${client.company_name})` : ''} ${subject} “${row.title}” in their portal.\n\n${detail}\n\nOpen it on their Client tab: ${link}`,
    `${name} ${subject} (${row.title}). ${link}`,
  );
}
