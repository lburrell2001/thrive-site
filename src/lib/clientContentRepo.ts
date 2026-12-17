// Client content (migration 094), server side. The files live in Lauren's
// OneDrive: Thrive Content/<client>/From Them/<YYYY-MM>/ for what the client
// sends (uploaded straight from their phone through a Graph upload session),
// Thrive Content/<client>/Posts/<post>/ for each post she makes (095): starting
// an edit moves the clips in, and she exports the finished file into the same
// folder. (Thrive Content/<client>/Edited/ is the older catch-all.)
// Synced to her Mac, they're just there in Finder; nothing is downloaded by
// hand. These tables keep the OneDrive item ids, notes and status.

import 'server-only';
import { randomUUID } from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import { graph, hasFilesWrite, loadConnection, outlookConfigured } from './outlook';
import { tellLauren } from './agencyNotify';
import { deliver, portalContact } from './clientNotify';
import { SITE_URL } from './seo';
import {
  clientFolderName, contentFileProblem, kindOf, MAX_FILES, monthFolder, safeName,
  type ContentMedia, type ContentPost, type ContentUpload, type EditedFile, type PostFile, type PostHistory, type UploadStatus,
} from './clientContent';

export class ContentError extends Error {
  constructor(message: string, readonly status = 400) { super(message); }
}

type DriveItem = {
  id: string;
  name: string;
  size?: number;
  webUrl?: string;
  lastModifiedDateTime?: string;
  file?: { mimeType?: string };
  folder?: unknown;
  parentReference?: { id?: string; path?: string };
  '@microsoft.graph.downloadUrl'?: string;
  thumbnails?: { large?: { url?: string }; medium?: { url?: string } }[];
};

const UPLOAD_COLUMNS = 'id, batch_id, note, file_name, size_bytes, mime, kind, status, favorite, admin_note, project_id, created_at, uploaded_at, item_id';
const POST_COLUMNS = 'id, client_id, project_id, title, caption, platforms, post_on, files, source_ids, status, client_note, history, sent_at, approved_at, posted_at, post_url, created_at';

const missingTable = (e: { message?: string; code?: string } | null) =>
  Boolean(e && (e.code === '42P01' || e.code === 'PGRST205' || /content_(uploads|posts|folders)/.test(e.message ?? '')));

// ------------------------------------------------------------ OneDrive

/** OneDrive is connected with file access (Settings → Email). */
export async function contentReady(db: SupabaseClient): Promise<boolean> {
  if (!outlookConfigured()) return false;
  const conn = await loadConnection(db);
  return Boolean(conn && !conn.last_error?.startsWith('Reconnect') && hasFilesWrite(conn.granted_scopes));
}

async function requireReady(db: SupabaseClient) {
  if (!(await contentReady(db))) {
    throw new ContentError('Uploads aren’t switched on yet. Text or email your videos to Lauren for now.', 503);
  }
}

/** A folder inside `parent` ('root' or an item id), made if missing. */
async function childFolder(db: SupabaseClient, parent: string, name: string): Promise<DriveItem> {
  const base = parent === 'root' ? '/me/drive/root' : `/me/drive/items/${parent}`;
  try {
    const found = await graph<DriveItem>(db, `${base}:/${encodeURIComponent(name)}`);
    if (found?.folder) return found;
  } catch { /* not there yet */ }
  return graph<DriveItem>(db, `${base}/children`, {
    method: 'POST',
    body: JSON.stringify({ name, folder: {}, '@microsoft.graph.conflictBehavior': 'rename' }),
  });
}

type FolderRow = { client_id: string; root_id: string; root_path: string; edited_id: string | null; web_url: string | null };

async function clientRow(db: SupabaseClient, clientId: string) {
  // portal_clients has no email column: it's on their sign-in.
  const { data, error } = await db.from('portal_clients').select('id, full_name, company_name').eq('id', clientId).maybeSingle();
  if (error) throw new ContentError(error.message, 500);
  if (!data) throw new ContentError('Client not found', 404);
  const user = await db.auth.admin.getUserById(clientId).catch(() => null);
  return { ...data, email: user?.data.user?.email ?? null } as { id: string; full_name: string | null; company_name: string | null; email: string | null };
}

/** The client's folder in OneDrive (made the first time). */
async function ensureFolder(db: SupabaseClient, clientId: string, fresh = false): Promise<FolderRow> {
  if (!fresh) {
    const { data, error } = await db.from('content_folders').select('client_id, root_id, root_path, edited_id, web_url').eq('client_id', clientId).maybeSingle();
    if (missingTable(error)) throw new ContentError('Run migration 094 in Supabase first.', 503);
    if (data) return data as FolderRow;
  }
  const client = await clientRow(db, clientId);
  const top = await childFolder(db, 'root', 'Thrive Content');
  const name = clientFolderName(client);
  const root = await childFolder(db, top.id, name);
  const edited = await childFolder(db, root.id, 'Edited');
  const row: FolderRow = { client_id: clientId, root_id: root.id, root_path: `Thrive Content/${root.name}`, edited_id: edited.id, web_url: root.webUrl ?? null };
  const { error } = await db.from('content_folders').upsert(row);
  if (error) throw new ContentError(missingTable(error) ? 'Run migration 094 in Supabase first.' : error.message, 500);
  return row;
}

/** This month's From Them folder. Rebuilds the folder row once if it was deleted in OneDrive. */
async function uploadFolder(db: SupabaseClient, clientId: string): Promise<string> {
  let folder = await ensureFolder(db, clientId);
  for (let attempt = 0; ; attempt++) {
    try {
      const from = await childFolder(db, folder.root_id, 'From Them');
      return (await childFolder(db, from.id, monthFolder())).id;
    } catch (e) {
      if (attempt > 0) throw e;
      folder = await ensureFolder(db, clientId, true);
    }
  }
}

async function editedFolder(db: SupabaseClient, clientId: string): Promise<string> {
  let folder = await ensureFolder(db, clientId);
  if (folder.edited_id) {
    try { await graph<DriveItem>(db, `/me/drive/items/${folder.edited_id}?$select=id`); return folder.edited_id; } catch { /* gone */ }
  }
  folder = await ensureFolder(db, clientId, true);
  return folder.edited_id!;
}

async function uploadSession(db: SupabaseClient, folderId: string, name: string): Promise<string> {
  const s = await graph<{ uploadUrl: string }>(db, `/me/drive/items/${folderId}:/${encodeURIComponent(safeName(name, 'upload'))}:/createUploadSession`, {
    method: 'POST',
    body: JSON.stringify({ item: { '@microsoft.graph.conflictBehavior': 'rename' } }),
  });
  if (!s?.uploadUrl) throw new ContentError('OneDrive didn’t open an upload. Try again.', 502);
  return s.uploadUrl;
}

const mediaOf = (it: DriveItem): ContentMedia => ({
  thumb: it.thumbnails?.[0]?.large?.url ?? it.thumbnails?.[0]?.medium?.url ?? null,
  src: it['@microsoft.graph.downloadUrl'] ?? null,
  web_url: it.webUrl ?? null,
});

// OneDrive's thumbnail and download links last about an hour: keep them 40
// minutes, so opening a client again (or the app coming back) doesn't ask
// Microsoft for every one again. Per server instance; a cold one just asks.
const MEDIA_TTL = 40 * 60_000;
const mediaCache = new Map<string, { at: number; media: ContentMedia }>();

/** Thumbnails and short-lived play links for OneDrive items, 20 per Graph batch. */
export async function mediaFor(db: SupabaseClient, ids: string[]): Promise<Record<string, ContentMedia>> {
  const out: Record<string, ContentMedia> = {};
  const now = Date.now();
  const unique = [...new Set(ids.filter(Boolean))].filter((id) => {
    const hit = mediaCache.get(id);
    if (hit && now - hit.at < MEDIA_TTL && hit.media.thumb) { out[id] = hit.media; return false; }
    return true;
  });
  if (mediaCache.size > 3000) for (const [k, v] of mediaCache) if (now - v.at >= MEDIA_TTL) mediaCache.delete(k);
  const groups: string[][] = [];
  for (let i = 0; i < unique.length; i += 20) groups.push(unique.slice(i, i + 20));
  await Promise.all(groups.map(async (group) => {
    try {
      const res = await graph<{ responses: { id: string; status: number; body: DriveItem }[] }>(db, '/$batch', {
        method: 'POST',
        body: JSON.stringify({ requests: group.map((id, i) => ({ id: String(i), method: 'GET', url: `/me/drive/items/${id}?$expand=thumbnails` })) }),
      });
      for (const r of res.responses ?? []) {
        if (r.status !== 200) continue;
        const media = mediaOf(r.body);
        out[group[Number(r.id)]] = media;
        mediaCache.set(group[Number(r.id)], { at: now, media });
      }
    } catch (e) {
      console.error('[content] media', e);
    }
  }));
  return out;
}

/** Only real OneDrive upload links may be proxied. */
export function isUploadUrl(url: string): boolean {
  try {
    const u = new URL(url);
    return u.protocol === 'https:' && /(^|\.)(sharepoint\.com|onedrive\.com|1drv\.com|microsoftpersonalcontent\.com)$/i.test(u.hostname);
  } catch { return false; }
}

/** PUT one chunk to an upload session from the server (when the browser can't reach OneDrive directly). */
export async function putChunk(uploadUrl: string, range: string, body: ArrayBuffer): Promise<{ done: boolean; item?: DriveItem }> {
  if (!/^bytes \d+-\d+\/\d+$/.test(range)) throw new ContentError('Bad range');
  if (!isUploadUrl(uploadUrl)) throw new ContentError('Bad upload link');
  const res = await fetch(uploadUrl, { method: 'PUT', headers: { 'Content-Range': range, 'Content-Length': String(body.byteLength) }, body, cache: 'no-store' });
  const json = (await res.json().catch(() => ({}))) as DriveItem & { error?: { message?: string } };
  if (res.status === 200 || res.status === 201) return { done: true, item: json };
  if (res.status === 202) return { done: false };
  throw new ContentError(`OneDrive: ${json.error?.message ?? `upload failed (${res.status})`}`, 502);
}

// ------------------------------------------------------------ client

/**
 * Everything is filed under a project: when none was picked, their social
 * media project (the newest active one), else their only active project.
 */
async function defaultProject(db: SupabaseClient, clientId: string): Promise<string | null> {
  const { data } = await db.from('portal_projects').select('id, kind').eq('client_id', clientId)
    .not('archived', 'is', true).is('completed_at', null).order('created_at', { ascending: false });
  const open = data ?? [];
  return (open.find((p) => p.kind === 'social') ?? (open.length === 1 ? open[0] : null))?.id ?? null;
}

/** A post made from clips goes under the clips' project. */
async function sourceProject(db: SupabaseClient, sourceIds: string[]): Promise<string | null> {
  if (!sourceIds.length) return null;
  const { data } = await db.from('content_uploads').select('project_id').in('id', sourceIds).not('project_id', 'is', null).limit(1);
  return (data?.[0]?.project_id as string | undefined) ?? null;
}

/** Archived projects' ids: their content is archived with them. */
async function archivedProjects(db: SupabaseClient, clientId?: string): Promise<Set<string>> {
  let q = db.from('portal_projects').select('id').eq('archived', true);
  if (clientId) q = q.eq('client_id', clientId);
  const { data } = await q;
  return new Set((data ?? []).map((r) => r.id as string));
}

const notify = (db: SupabaseClient, clientId: string, text: string, color = '#9409ce') =>
  db.from('portal_activity').insert({ client_id: clientId, text, dot_color: color }).then(() => undefined, () => undefined);

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

function countLabel(kinds: string[]): string {
  const v = kinds.filter((k) => k === 'video').length;
  const p = kinds.length - v;
  return [v ? plural(v, 'video', 'videos') : null, p ? plural(p, 'photo', 'photos') : null].filter(Boolean).join(' and ');
}

type StartFile = { name: string; size: number; type: string };

/** Open an upload session per file; rows wait as 'uploading' until the browser says it finished. */
export async function startUploads(
  db: SupabaseClient, clientId: string,
  input: { note?: string | null; project_id?: string | null; files: StartFile[] },
) {
  if (!input.files.length) throw new ContentError('Pick at least one video or photo.');
  if (input.files.length > MAX_FILES) throw new ContentError(`Send up to ${MAX_FILES} at a time.`);
  for (const f of input.files) {
    const problem = contentFileProblem(f);
    if (problem) throw new ContentError(problem);
  }
  await requireReady(db);
  let projectId: string | null = null;
  if (input.project_id) {
    const { data } = await db.from('portal_projects').select('id').eq('id', input.project_id).eq('client_id', clientId).maybeSingle();
    projectId = data?.id ?? null;
  }
  projectId ??= await defaultProject(db, clientId);
  const folderId = await uploadFolder(db, clientId);
  const batchId = randomUUID();
  const note = input.note?.trim() || null;
  const rows = await Promise.all(input.files.map(async (f) => ({
    id: randomUUID(),
    client_id: clientId,
    project_id: projectId,
    batch_id: batchId,
    note,
    file_name: f.name.slice(0, 300),
    size_bytes: f.size,
    mime: f.type || null,
    kind: kindOf(f.type, f.name),
    folder_id: folderId,
    upload_url: await uploadSession(db, folderId, f.name),
    status: 'uploading' as UploadStatus,
  })));
  const { error } = await db.from('content_uploads').insert(rows);
  if (error) throw new ContentError(missingTable(error) ? 'Run migration 094 in Supabase first.' : error.message, 500);
  return { batch_id: batchId, uploads: rows.map((r) => ({ id: r.id, name: r.file_name, upload_url: r.upload_url })) };
}

async function ownUpload(db: SupabaseClient, clientId: string, id: string) {
  const { data } = await db.from('content_uploads').select('id, client_id, status, folder_id, upload_url').eq('id', id).maybeSingle();
  if (!data || data.client_id !== clientId) throw new ContentError('Upload not found', 404);
  return data as { id: string; client_id: string; status: UploadStatus; folder_id: string | null; upload_url: string | null };
}

async function finishRow(db: SupabaseClient, id: string, item: DriveItem) {
  await db.from('content_uploads').update({
    status: 'new',
    item_id: item.id,
    web_url: item.webUrl ?? null,
    ...(item.size ? { size_bytes: item.size } : {}),
    upload_url: null,
    uploaded_at: new Date().toISOString(),
  }).eq('id', id).eq('status', 'uploading');
}

/** A chunk the browser couldn't send to OneDrive itself. */
export async function proxyClientChunk(db: SupabaseClient, clientId: string, id: string, range: string, body: ArrayBuffer) {
  const row = await ownUpload(db, clientId, id);
  if (row.status !== 'uploading' || !row.upload_url) throw new ContentError('This upload already finished or was stopped.', 409);
  const r = await putChunk(row.upload_url, range, body);
  if (r.done && r.item?.id) await finishRow(db, id, r.item);
  return { done: r.done, item: r.item ? { id: r.item.id } : null };
}

/** The browser finished sending straight to OneDrive: check the file is in the right folder and mark it sent. */
export async function completeUpload(db: SupabaseClient, clientId: string, id: string, itemId: string) {
  const row = await ownUpload(db, clientId, id);
  if (row.status !== 'uploading') return;
  const item = await graph<DriveItem>(db, `/me/drive/items/${encodeURIComponent(itemId)}?$select=id,name,size,webUrl,parentReference`);
  if (!item?.id || item.parentReference?.id !== row.folder_id) throw new ContentError('That file isn’t where it should be.', 409);
  await finishRow(db, id, item);
}

export async function failUpload(db: SupabaseClient, clientId: string, id: string) {
  const row = await ownUpload(db, clientId, id);
  if (row.status !== 'uploading') return;
  if (row.upload_url && isUploadUrl(row.upload_url)) await fetch(row.upload_url, { method: 'DELETE' }).catch(() => undefined);
  await db.from('content_uploads').update({ status: 'failed', upload_url: null }).eq('id', id);
}

/** All of a batch is in: tell Lauren once. */
export async function finishBatch(db: SupabaseClient, clientId: string, batchId: string) {
  const { data } = await db.from('content_uploads').select('file_name, kind, note, status').eq('client_id', clientId).eq('batch_id', batchId);
  const sent = (data ?? []).filter((r) => r.status === 'new');
  if (!sent.length) return;
  const client = await clientRow(db, clientId);
  const who = client.full_name || client.company_name || 'A client';
  const what = countLabel(sent.map((r) => r.kind));
  const note = sent[0].note as string | null;
  await notify(db, clientId, `Sent ${what}`);
  await tellLauren(
    `${who} sent you ${what}`,
    [
      `${who}${client.company_name && client.full_name ? ` (${client.company_name})` : ''} sent ${what}:`,
      ...sent.map((r) => `• ${r.file_name}`),
      note ? `\nTheir note:\n${note}` : '',
      `\nThey're in your OneDrive under Thrive Content. Watch them here: ${SITE_URL}/admin/content?client=${clientId}`,
    ].filter(Boolean).join('\n'),
    `${who} sent ${what}${note ? `: "${note.slice(0, 80)}"` : ''}. ${SITE_URL}/admin/content?client=${clientId}`,
  );
}

const asPost = (r: Record<string, unknown>): ContentPost => ({
  ...(r as unknown as ContentPost),
  platforms: (r.platforms as string[] | null) ?? [],
  files: (r.files as PostFile[] | null) ?? [],
  source_ids: (r.source_ids as string[] | null) ?? [],
  history: (r.history as PostHistory[] | null) ?? [],
});

async function withPostMedia(db: SupabaseClient, posts: ContentPost[], when: (p: ContentPost) => boolean) {
  const ids = posts.filter(when).flatMap((p) => p.files.map((f) => f.item_id));
  const media = ids.length ? await mediaFor(db, ids) : {};
  return posts.map((p) => (when(p) ? { ...p, files: p.files.map((f) => ({ ...f, media: media[f.item_id] ?? null })) } : p));
}

/** The portal page: what they sent, and posts waiting on them. */
export async function clientContent(db: SupabaseClient, clientId: string) {
  const [ready, uploads, posts, projects] = await Promise.all([
    contentReady(db),
    db.from('content_uploads').select(UPLOAD_COLUMNS).eq('client_id', clientId).not('status', 'in', '(uploading,failed)').order('created_at', { ascending: false }).limit(60),
    db.from('content_posts').select(POST_COLUMNS).eq('client_id', clientId).neq('status', 'draft').order('created_at', { ascending: false }).limit(60),
    db.from('portal_projects').select('id, name, kind, archived').eq('client_id', clientId).order('created_at', { ascending: false }),
  ]);
  if (missingTable(uploads.error) || missingTable(posts.error)) return { ready: false, social: false, projects: [], uploads: [], posts: [] };
  const gone = new Set((projects.data ?? []).filter((p) => p.archived).map((p) => p.id as string));
  const list = ((uploads.data ?? []) as ContentUpload[]).filter((u) => !u.project_id || !gone.has(u.project_id));
  const media = ready ? await mediaFor(db, list.slice(0, 24).map((u) => u.item_id!).filter(Boolean)) : {};
  const livePosts = (posts.data ?? []).map(asPost).filter((p) => !p.project_id || !gone.has(p.project_id));
  const postList = ready ? await withPostMedia(db, livePosts, (p) => p.status !== 'posted') : livePosts;
  const open = (projects.data ?? []).filter((p) => !p.archived);
  return {
    ready,
    social: open.some((p) => p.kind === 'social') || list.length > 0 || postList.length > 0,
    projects: open.map((p) => ({ id: p.id as string, name: p.name as string, social: p.kind === 'social' })),
    uploads: list.map((u) => ({ ...u, media: u.item_id ? media[u.item_id] ?? null : null })),
    posts: postList,
  };
}

/** Whether to show "Send Content" in their sidebar. */
export async function clientHasContent(db: SupabaseClient, clientId: string): Promise<boolean> {
  const [social, any] = await Promise.all([
    db.from('portal_projects').select('id').eq('client_id', clientId).eq('kind', 'social').not('archived', 'is', true).limit(1),
    db.from('content_uploads').select('id').eq('client_id', clientId).limit(1),
  ]);
  return Boolean(social.data?.length || (!any.error && any.data?.length));
}

/** Posts sent to them and not answered yet (the dashboard banner). */
export async function postsWaiting(db: SupabaseClient, clientId: string): Promise<{ id: string; title: string }[]> {
  const { data, error } = await db.from('content_posts').select('id, title, project_id').eq('client_id', clientId).eq('status', 'sent').order('sent_at', { ascending: false });
  if (error) return [];
  const gone = await archivedProjects(db, clientId);
  return (data ?? []).filter((p) => !p.project_id || !gone.has(p.project_id)).map((p) => ({ id: p.id as string, title: p.title as string }));
}

export async function respondToPost(db: SupabaseClient, clientId: string, postId: string, answer: 'approve' | 'changes', note?: string | null) {
  const { data } = await db.from('content_posts').select(POST_COLUMNS).eq('id', postId).maybeSingle();
  if (!data || data.client_id !== clientId) throw new ContentError('Post not found', 404);
  const post = asPost(data);
  if (post.status !== 'sent') throw new ContentError(post.status === 'approved' ? 'You already approved this one.' : 'This post isn’t waiting on you.', 409);
  const text = note?.trim() || null;
  if (answer === 'changes' && !text) throw new ContentError('Tell me what to change.');
  const now = new Date().toISOString();
  const history = [...post.history, { at: now, by: 'client' as const, action: answer === 'approve' ? 'approved' : 'asked for changes', note: text }];
  const { error } = await db.from('content_posts').update(answer === 'approve'
    ? { status: 'approved', approved_at: now, client_note: text, history, updated_at: now }
    : { status: 'changes', client_note: text, history, updated_at: now }).eq('id', postId).eq('status', 'sent');
  if (error) throw new ContentError(error.message, 500);
  const client = await clientRow(db, clientId);
  const who = client.full_name || client.company_name || 'Your client';
  await notify(db, clientId, answer === 'approve' ? `Approved the post “${post.title}”` : `Asked for changes to “${post.title}”`, answer === 'approve' ? '#0cf574' : '#fd6100');
  await tellLauren(
    answer === 'approve' ? `${who} approved “${post.title}”` : `${who} wants changes to “${post.title}”`,
    [
      answer === 'approve' ? `${who} approved the post “${post.title}”. It's ready to schedule.` : `${who} asked for changes to “${post.title}”:`,
      text ? `\n${text}` : '',
      `\n${SITE_URL}/admin/content?client=${clientId}&post=${postId}`,
    ].join('\n'),
    answer === 'approve'
      ? `${who} approved "${post.title}". Ready to schedule. ${SITE_URL}/admin/content?client=${clientId}`
      : `${who} wants changes to "${post.title}": ${text?.slice(0, 100)}. ${SITE_URL}/admin/content?client=${clientId}`,
  );
}

// ------------------------------------------------------------ admin

export type ContentClientSummary = {
  client_id: string;
  name: string;
  company: string | null;
  new_count: number;
  total: number;
  last_upload: string | null;
  waiting: number;   // posts sent, not answered
  approved: number;  // ready to post
  changes: number;   // they asked for changes
  social: boolean;
  folder_url: string | null;
};

export async function contentOverview(db: SupabaseClient): Promise<{ ready: boolean; clients: ContentClientSummary[]; missing?: boolean }> {
  const [ready, uploads, posts, social, folders] = await Promise.all([
    contentReady(db),
    db.from('content_uploads').select('client_id, status, created_at, project_id').not('status', 'in', '(uploading,failed)').order('created_at', { ascending: false }).limit(5000),
    db.from('content_posts').select('client_id, status, project_id').in('status', ['sent', 'approved', 'changes']),
    db.from('portal_projects').select('client_id').eq('kind', 'social').not('archived', 'is', true),
    db.from('content_folders').select('client_id, web_url'),
  ]);
  if (missingTable(uploads.error)) return { ready, clients: [], missing: true };
  const gone = await archivedProjects(db);
  const live = <T extends { project_id?: string | null }>(r: T) => !r.project_id || !gone.has(r.project_id);
  const by = new Map<string, ContentClientSummary>();
  const row = (id: string) => {
    let r = by.get(id);
    if (!r) { r = { client_id: id, name: '', company: null, new_count: 0, total: 0, last_upload: null, waiting: 0, approved: 0, changes: 0, social: false, folder_url: null }; by.set(id, r); }
    return r;
  };
  for (const u of (uploads.data ?? []).filter(live)) {
    const r = row(u.client_id);
    r.total++;
    if (u.status === 'new') r.new_count++;
    if (!r.last_upload) r.last_upload = u.created_at;
  }
  for (const p of (posts.data ?? []).filter(live)) {
    const r = row(p.client_id);
    if (p.status === 'sent') r.waiting++;
    if (p.status === 'approved') r.approved++;
    if (p.status === 'changes') r.changes++;
  }
  for (const p of social.data ?? []) row(p.client_id).social = true;
  for (const f of folders.data ?? []) if (by.has(f.client_id)) row(f.client_id).folder_url = f.web_url;
  const ids = [...by.keys()];
  if (ids.length) {
    const { data } = await db.from('portal_clients').select('id, full_name, company_name').in('id', ids);
    for (const c of data ?? []) {
      const r = by.get(c.id)!;
      r.name = c.full_name || c.company_name || 'Client';
      r.company = c.company_name;
    }
  }
  const clients = [...by.values()].filter((r) => r.name).sort((a, b) =>
    (b.new_count + b.changes + b.approved) - (a.new_count + a.changes + a.approved) || (b.last_upload ?? '').localeCompare(a.last_upload ?? '') || a.name.localeCompare(b.name));
  return { ready, clients };
}

export async function contentForClient(db: SupabaseClient, clientId: string) {
  const client = await clientRow(db, clientId);
  const ready = await contentReady(db);
  const [uploads, posts, folder, projects] = await Promise.all([
    db.from('content_uploads').select(UPLOAD_COLUMNS).eq('client_id', clientId).not('status', 'in', '(uploading,failed)').order('created_at', { ascending: false }).limit(300),
    db.from('content_posts').select('*').eq('client_id', clientId).order('created_at', { ascending: false }).limit(200),
    db.from('content_folders').select('root_path, edited_id, web_url').eq('client_id', clientId).maybeSingle(),
    db.from('portal_projects').select('id, name, kind, archived').eq('client_id', clientId).order('created_at', { ascending: false }),
  ]);
  if (missingTable(uploads.error)) throw new ContentError('Run migration 094 in Supabase first.', 503);
  // Anything filed under an archived project is archived with it.
  const gone = new Set((projects.data ?? []).filter((p) => p.archived).map((p) => p.id as string));
  const list = ((uploads.data ?? []) as ContentUpload[]).filter((u) => !u.project_id || !gone.has(u.project_id));
  const postList = (posts.data ?? []).map(asPost).filter((p) => !p.project_id || !gone.has(p.project_id));

  let edited: EditedFile[] = [];
  let mediaMap: Record<string, ContentMedia> = {};
  let postsOut = postList;
  if (ready) {
    const inPost = new Map<string, string>();
    for (const p of postList) for (const f of p.files) inPost.set(f.item_id, p.id);
    const [m, e, withMedia] = await Promise.all([
      mediaFor(db, list.filter((u) => u.status !== 'skipped').slice(0, 150).map((u) => u.item_id!).filter(Boolean)),
      folder.data?.edited_id
        ? graph<{ value: DriveItem[] }>(db, `/me/drive/items/${folder.data.edited_id}/children?$expand=thumbnails&$top=200`).catch(() => ({ value: [] as DriveItem[] }))
        : Promise.resolve({ value: [] as DriveItem[] }),
      withPostMedia(db, postList, (p) => p.status !== 'posted'),
    ]);
    mediaMap = m;
    postsOut = await withFound(db, withMedia, list);
    edited = (e.value ?? [])
      .filter((it) => it.file && kindOf(it.file.mimeType, it.name) !== 'other')
      .map((it) => ({
        item_id: it.id, name: it.name, mime: it.file?.mimeType ?? null, size: it.size ?? 0,
        media: mediaOf(it), modified_at: it.lastModifiedDateTime ?? null, in_post: inPost.get(it.id) ?? null,
      }))
      .sort((a, b) => (b.modified_at ?? '').localeCompare(a.modified_at ?? ''));
  }
  return {
    ready,
    client: { id: client.id, name: client.full_name || client.email || 'Client', company: client.company_name },
    folder: folder.data ? { path: folder.data.root_path as string, web_url: folder.data.web_url as string | null } : null,
    projects: (projects.data ?? []).filter((p) => !p.archived).map((p) => ({ id: p.id as string, name: p.name as string, social: p.kind === 'social' })),
    uploads: list.map((u) => ({ ...u, media: u.item_id ? mediaMap[u.item_id] ?? null : null })),
    posts: postsOut,
    edited,
  };
}

/** Each open post's own folder: the files in it other than its clips (the finished edit). */
async function withFound(db: SupabaseClient, posts: ContentPost[], uploads: ContentUpload[]): Promise<ContentPost[]> {
  const clipItems = new Set(uploads.map((u) => u.item_id).filter(Boolean));
  return Promise.all(posts.map(async (p) => {
    if (!p.folder_id || p.status === 'posted') return p;
    const res = await graph<{ value: DriveItem[] }>(db, `/me/drive/items/${p.folder_id}/children?$expand=thumbnails&$top=200`).catch(() => null);
    if (!res) return { ...p, found: [] };
    const found = (res.value ?? [])
      .filter((it) => it.file && !clipItems.has(it.id) && kindOf(it.file.mimeType, it.name) !== 'other')
      .map((it) => ({
        item_id: it.id, name: it.name, mime: it.file?.mimeType ?? null, size: it.size ?? 0,
        media: mediaOf(it), modified_at: it.lastModifiedDateTime ?? null, in_post: p.id,
      }))
      .sort((a, b) => (b.modified_at ?? '').localeCompare(a.modified_at ?? ''));
    return { ...p, found };
  }));
}

/** Move the client's clips into a post's folder (no copying: OneDrive just files them there). */
async function moveClips(db: SupabaseClient, clientId: string, folderId: string, sourceIds: string[]) {
  if (!sourceIds.length) return;
  const { data } = await db.from('content_uploads').select('id, item_id, folder_id').eq('client_id', clientId).in('id', sourceIds);
  await Promise.all((data ?? []).map(async (u) => {
    if (!u.item_id || u.folder_id === folderId) return;
    try {
      await graph(db, `/me/drive/items/${u.item_id}`, { method: 'PATCH', body: JSON.stringify({ parentReference: { id: folderId } }) });
      await db.from('content_uploads').update({ folder_id: folderId }).eq('id', u.id);
    } catch (e) {
      console.error('[content] move clip', u.id, e);
    }
  }));
}

/**
 * Start an edit: a draft post with its own folder, Thrive Content/<client>/Posts/<name>,
 * and the picked clips moved into it, ready to open in CapCut.
 */
export async function startEdit(db: SupabaseClient, clientId: string, input: { title: string; source_ids: string[]; project_id?: string | null }) {
  await clientRow(db, clientId);
  await requireReady(db);
  const title = input.title.trim();
  if (!title) throw new ContentError('Give it a name.');
  const root = await ensureFolder(db, clientId);
  let folder: DriveItem;
  try {
    const posts = await childFolder(db, root.root_id, 'Posts');
    folder = await graph<DriveItem>(db, `/me/drive/items/${posts.id}/children`, {
      method: 'POST',
      body: JSON.stringify({ name: safeName(title, 'Post'), folder: {}, '@microsoft.graph.conflictBehavior': 'rename' }),
    });
  } catch {
    const fresh = await ensureFolder(db, clientId, true);
    const posts = await childFolder(db, fresh.root_id, 'Posts');
    folder = await graph<DriveItem>(db, `/me/drive/items/${posts.id}/children`, {
      method: 'POST',
      body: JSON.stringify({ name: safeName(title, 'Post'), folder: {}, '@microsoft.graph.conflictBehavior': 'rename' }),
    });
  }
  const now = new Date().toISOString();
  const { data, error } = await db.from('content_posts').insert({
    client_id: clientId,
    project_id: input.project_id ?? await sourceProject(db, input.source_ids) ?? await defaultProject(db, clientId),
    title,
    files: [],
    source_ids: input.source_ids,
    folder_id: folder.id,
    folder_path: `${root.root_path}/Posts/${folder.name}`,
    folder_url: folder.webUrl ?? null,
    history: [{ at: now, by: 'admin', action: 'started' }],
  }).select('id').single();
  if (error) throw new ContentError(/folder_/.test(error.message) ? 'Run migration 095 in Supabase first.' : error.message, 500);
  await moveClips(db, clientId, folder.id, input.source_ids);
  if (input.source_ids.length) await db.from('content_uploads').update({ status: 'using' }).eq('client_id', clientId).in('id', input.source_ids).eq('status', 'new');
  return { id: data.id as string };
}

/** Make the client's folders now (Lauren's "Set up the folder"), so she can export into Edited. */
export async function setUpFolder(db: SupabaseClient, clientId: string) {
  await requireReady(db);
  await editedFolder(db, clientId);
  const { data } = await db.from('content_folders').select('root_path, web_url').eq('client_id', clientId).maybeSingle();
  return data;
}

export async function updateUpload(db: SupabaseClient, id: string, patch: { status?: UploadStatus; favorite?: boolean; admin_note?: string | null }) {
  const update: Record<string, unknown> = {};
  if (patch.status && ['new', 'using', 'used', 'skipped'].includes(patch.status)) update.status = patch.status;
  if (typeof patch.favorite === 'boolean') update.favorite = patch.favorite;
  if (patch.admin_note !== undefined) update.admin_note = patch.admin_note?.trim() || null;
  if (!Object.keys(update).length) return;
  const { error } = await db.from('content_uploads').update(update).eq('id', id);
  if (error) throw new ContentError(error.message, 500);
}

/** An upload session into the client's Edited folder, for a finished file Lauren sends from admin. */
export async function adminUploadSession(db: SupabaseClient, clientId: string, file: StartFile, postId?: string | null) {
  const problem = contentFileProblem(file);
  if (problem) throw new ContentError(problem);
  await requireReady(db);
  let folderId: string | null = null;
  if (postId) {
    const post = await loadPost(db, postId);
    if (post.client_id !== clientId) throw new ContentError('Post not found', 404);
    folderId = post.folder_id ?? null;
  }
  folderId ??= await editedFolder(db, clientId);
  return { upload_url: await uploadSession(db, folderId, file.name) };
}

async function filesOf(db: SupabaseClient, ids: string[]): Promise<PostFile[]> {
  return Promise.all(ids.map(async (id) => {
    const it = await graph<DriveItem>(db, `/me/drive/items/${encodeURIComponent(id)}?$select=id,name,size,file`);
    return { item_id: it.id, name: it.name, mime: it.file?.mimeType ?? null, size: it.size ?? 0 };
  }));
}

export type PostInput = {
  title: string;
  caption?: string | null;
  platforms?: string[];
  post_on?: string | null;
  project_id?: string | null;
  item_ids: string[];
  source_ids?: string[];
};

async function markUsed(db: SupabaseClient, clientId: string, ids: string[]) {
  if (ids.length) await db.from('content_uploads').update({ status: 'used' }).eq('client_id', clientId).in('id', ids);
}

export async function createPost(db: SupabaseClient, clientId: string, input: PostInput, send: boolean) {
  await clientRow(db, clientId);
  if (send && !input.item_ids.length) throw new ContentError('Add the finished video or photo.');
  await requireReady(db);
  const files = await filesOf(db, input.item_ids);
  const now = new Date().toISOString();
  const { data, error } = await db.from('content_posts').insert({
    client_id: clientId,
    project_id: input.project_id ?? await sourceProject(db, input.source_ids ?? []) ?? await defaultProject(db, clientId),
    title: input.title.trim(),
    caption: input.caption?.trim() || null,
    platforms: input.platforms ?? [],
    post_on: input.post_on || null,
    files,
    source_ids: input.source_ids ?? [],
    history: [{ at: now, by: 'admin', action: 'made' }],
  }).select('id').single();
  if (error) throw new ContentError(missingTable(error) ? 'Run migration 094 in Supabase first.' : error.message, 500);
  await markUsed(db, clientId, input.source_ids ?? []);
  const result = send ? await sendPost(db, data.id) : null;
  return { id: data.id as string, sent: result };
}

async function loadPost(db: SupabaseClient, id: string) {
  const { data } = await db.from('content_posts').select('*').eq('id', id).maybeSingle();
  if (!data) throw new ContentError('Post not found', 404);
  return asPost(data);
}

export async function editPost(db: SupabaseClient, id: string, input: Partial<PostInput>) {
  const post = await loadPost(db, id);
  if (post.status === 'posted') throw new ContentError('This one is already posted.', 409);
  const update: Record<string, unknown> = { updated_at: new Date().toISOString() };
  if (input.title !== undefined) {
    update.title = input.title.trim();
    if (post.folder_id && update.title && update.title !== post.title) {
      // Keep the OneDrive folder named after the post (best effort: it may be open in CapCut).
      const renamed = await graph<DriveItem>(db, `/me/drive/items/${post.folder_id}`, {
        method: 'PATCH', body: JSON.stringify({ name: safeName(String(update.title), 'Post'), '@microsoft.graph.conflictBehavior': 'rename' }),
      }).catch(() => null);
      if (renamed && post.folder_path) update.folder_path = `${post.folder_path.slice(0, post.folder_path.lastIndexOf('/'))}/${renamed.name}`;
    }
  }
  if (input.caption !== undefined) update.caption = input.caption?.trim() || null;
  if (input.platforms !== undefined) update.platforms = input.platforms;
  if (input.post_on !== undefined) update.post_on = input.post_on || null;
  if (input.project_id !== undefined) update.project_id = input.project_id;
  if (input.item_ids) {
    if (!input.item_ids.length && post.status !== 'draft' && post.status !== 'changes') throw new ContentError('A post needs at least one file.');
    update.files = await filesOf(db, input.item_ids);
  }
  if (input.source_ids) {
    update.source_ids = input.source_ids;
    if (post.folder_id) {
      await moveClips(db, post.client_id, post.folder_id, input.source_ids.filter((x) => !post.source_ids.includes(x)));
      await db.from('content_uploads').update({ status: 'using' }).eq('client_id', post.client_id).in('id', input.source_ids).eq('status', 'new');
    } else {
      await markUsed(db, post.client_id, input.source_ids);
    }
  }
  const { error } = await db.from('content_posts').update(update).eq('id', id);
  if (error) throw new ContentError(error.message, 500);
}

/** Send it to the client to approve (again, after changes). */
export async function sendPost(db: SupabaseClient, id: string): Promise<string> {
  const post = await loadPost(db, id);
  if (post.status === 'posted') throw new ContentError('This one is already posted.', 409);
  if (!post.files.length) throw new ContentError('Add the finished video or photo first.');
  const again = post.status !== 'draft';
  await markUsed(db, post.client_id, post.source_ids);
  const now = new Date().toISOString();
  await db.from('content_posts').update({
    status: 'sent', sent_at: now, updated_at: now,
    history: [...post.history, { at: now, by: 'admin', action: again ? 'sent an update' : 'sent' }],
  }).eq('id', id);
  await notify(db, post.client_id, again ? `An update to “${post.title}” is ready for you to check` : `A post is ready for you to approve: “${post.title}”`, '#e50586');
  const contact = await portalContact(db, post.client_id);
  if (!contact) return 'Not sent: client not found';
  const when = post.post_on ? new Date(`${post.post_on}T12:00:00`).toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' }) : null;
  const report = await deliver(db, contact, {
    subject: again ? `Updated for you: ${post.title}` : `A post for you to approve: ${post.title}`,
    eyebrow: 'Social media',
    headline: again ? 'I made the changes. Take another look.' : 'I made a post from your content. Take a look!',
    detail: [
      post.caption ? `Caption:\n${post.caption}` : null,
      post.platforms.length ? `For ${post.platforms.join(', ')}` : null,
      when ? `Going up ${when}` : null,
      'Approve it, or tell me what to change, in your client portal.',
    ].filter(Boolean).join('\n\n'),
    ctaUrl: `${SITE_URL}/portal/content?post=${post.id}`,
    ctaLabel: 'See the post',
    sms: again ? `I updated "${post.title}". Take another look in your client portal:` : `A post is ready for you to approve: "${post.title}". See it in your client portal:`,
  }, { email: true, sms: true });
  const parts = [report.email.status === 'sent' ? `emailed ${report.email.to}` : null, report.sms.status === 'sent' ? 'texted' : null].filter(Boolean);
  return parts.length ? `Sent: ${parts.join(' and ')}` : `Saved, but not sent${report.email.error ? `: ${report.email.error}` : ''}`;
}

export async function markPosted(db: SupabaseClient, id: string, postUrl?: string | null) {
  const post = await loadPost(db, id);
  const now = new Date().toISOString();
  const url = postUrl?.trim() || null;
  if (url && !/^https?:\/\//i.test(url)) throw new ContentError('The post link should start with https://');
  await db.from('content_posts').update({
    status: 'posted', posted_at: now, post_url: url, updated_at: now,
    history: [...post.history, { at: now, by: 'admin', action: 'posted' }],
  }).eq('id', id);
  await notify(db, post.client_id, `Posted: “${post.title}”`, '#0cf574');
}

export async function deletePost(db: SupabaseClient, id: string) {
  const { error } = await db.from('content_posts').delete().eq('id', id);
  if (error) throw new ContentError(error.message, 500);
}

/** Home: new content and answered posts, by client. */
export async function contentWaiting(db: SupabaseClient) {
  const o = await contentOverview(db);
  return o.clients.filter((c) => c.new_count || c.approved || c.changes);
}

// ------------------------------------------------------------ archiving a project (096)

export type MovedItem = { kind: 'post' | 'upload'; id: string; item_id: string; from: string; from_path?: string | null };

/**
 * A project archived: its post folders, and their clips not filed in a post,
 * move to Thrive Content/<client>/<project>/Archive in OneDrive. Returns what
 * moved and from where, so Restore can put it back. Does nothing when
 * OneDrive isn't connected.
 */
export async function archiveProjectContent(db: SupabaseClient, clientId: string, projectId: string, projectName: string): Promise<MovedItem[]> {
  if (!(await contentReady(db))) return [];
  const [posts, uploads] = await Promise.all([
    db.from('content_posts').select('*').eq('project_id', projectId),
    db.from('content_uploads').select('id, item_id, folder_id').eq('project_id', projectId).not('item_id', 'is', null),
  ]);
  const postRows = (posts.data ?? []).filter((p) => p.folder_id) as { id: string; folder_id: string; folder_path: string | null; source_ids: string[] | null }[];
  const inPosts = new Set(postRows.flatMap((p) => p.source_ids ?? []));
  const loose = ((uploads.data ?? []) as { id: string; item_id: string; folder_id: string | null }[]).filter((u) => !inPosts.has(u.id));
  if (!postRows.length && !loose.length) return [];

  const root = await ensureFolder(db, clientId);
  const project = await childFolder(db, root.root_id, safeName(projectName, 'Project'));
  const archive = await childFolder(db, project.id, 'Archive');
  const archivePath = `${root.root_path}/${project.name}/Archive`;
  const moved: MovedItem[] = [];

  for (const p of postRows) {
    try {
      const it = await graph<DriveItem>(db, `/me/drive/items/${p.folder_id}?$select=id,parentReference`);
      const from = it.parentReference?.id;
      if (!from || from === archive.id) continue;
      const done = await graph<DriveItem>(db, `/me/drive/items/${p.folder_id}`, {
        method: 'PATCH', body: JSON.stringify({ parentReference: { id: archive.id }, '@microsoft.graph.conflictBehavior': 'rename' }),
      });
      await db.from('content_posts').update({ folder_path: `${archivePath}/${done.name}`, folder_url: done.webUrl ?? null }).eq('id', p.id);
      moved.push({ kind: 'post', id: p.id, item_id: p.folder_id, from, from_path: p.folder_path });
    } catch (e) { console.error('[archive] move post folder', p.id, e); }
  }
  for (const u of loose) {
    try {
      const it = await graph<DriveItem>(db, `/me/drive/items/${u.item_id}?$select=id,parentReference`);
      const from = it.parentReference?.id;
      if (!from || from === archive.id) continue;
      await graph(db, `/me/drive/items/${u.item_id}`, {
        method: 'PATCH', body: JSON.stringify({ parentReference: { id: archive.id }, '@microsoft.graph.conflictBehavior': 'rename' }),
      });
      await db.from('content_uploads').update({ folder_id: archive.id }).eq('id', u.id);
      moved.push({ kind: 'upload', id: u.id, item_id: u.item_id, from });
    } catch (e) { console.error('[archive] move clip', u.id, e); }
  }
  return moved;
}

/** Restore: put what archiving moved back where it was. */
export async function restoreProjectContent(db: SupabaseClient, moved: MovedItem[]) {
  if (!moved.length || !(await contentReady(db))) return 0;
  let n = 0;
  for (const m of moved) {
    try {
      const done = await graph<DriveItem>(db, `/me/drive/items/${m.item_id}`, {
        method: 'PATCH', body: JSON.stringify({ parentReference: { id: m.from }, '@microsoft.graph.conflictBehavior': 'rename' }),
      });
      if (m.kind === 'post') {
        const path = m.from_path ? `${m.from_path.slice(0, m.from_path.lastIndexOf('/'))}/${done.name}` : null;
        await db.from('content_posts').update({ folder_path: path, folder_url: done.webUrl ?? null }).eq('id', m.id);
      } else {
        await db.from('content_uploads').update({ folder_id: m.from }).eq('id', m.id);
      }
      n++;
    } catch (e) { console.error('[restore] move back', m.id, e); }
  }
  return n;
}
