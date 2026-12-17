'use client';

// One client's content (094/095), in the order the work happens:
//   1 New clips — what they sent. Pick the clips for one post → Start an edit.
//   2 Editing   — each edit has its own OneDrive folder (Thrive Content/<client>/
//                 Posts/<name>) with the clips moved in. ① get the clips into
//                 CapCut / Edits (Finder on the Mac, or saved to the phone),
//                 ② the finished file back into that folder (export there, or
//                 upload it), ③ caption → send to the client for approval.
//                 Posts they asked to change come back here.
//   3 With them — waiting on their answer.
//   4 Ready to post — approved: copy the caption, save the file, mark posted.
//   5 Posted.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import w from '../crm/workspace.module.css';
import p from '../proposals/proposals.module.css';
import c from '../crm/crm.module.css';
import s from './content.module.css';
import { apiGet, apiSend } from '../proposals/adminApi';
import { adminHeaders } from '@/lib/adminSession';
import { useCrm } from '../crm/CrmContext';
import { eachLimit, uploadToOneDrive } from '@/lib/oneDriveUpload';
import { canShareFiles, downloadFiles, prepareFiles, shareFiles, type SaveFile } from '@/lib/saveToDevice';
import { useBrowser } from '@/components/content/InstallGuide';
import { readCache, writeCache } from '@/lib/pageCache';
import {
  CONTENT_ACCEPT, PARALLEL_UPLOADS, PLATFORMS, contentFileProblem, kindOf, sizeLabel,
  type ContentMedia, type ContentPost, type ContentUpload, type EditedFile, type PostStatus,
} from '@/lib/clientContent';

type Detail = {
  ready: boolean;
  client: { id: string; name: string; company: string | null };
  folder: { path: string; web_url: string | null } | null;
  projects: { id: string; name: string; social: boolean }[];
  uploads: ContentUpload[];
  posts: ContentPost[];
  edited: EditedFile[];
};

type Step = 'clips' | 'editing' | 'sent' | 'approved' | 'posted';
type Media = { name: string; mime: string | null; media?: ContentMedia | null };

const shortDay = (d: string) => new Date(d).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
const longDay = (d: string) => new Date(d.length === 10 ? `${d}T12:00:00` : d).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
const timeOf = (d: string) => new Date(d).toLocaleString('en-US', { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
const firstName = (n: string) => n.split(/\s+/)[0] || n;
const toggle = (list: string[], id: string) => (list.includes(id) ? list.filter((x) => x !== id) : [...list, id]);

export function OneDriveOff() {
  return (
    <div className={w.card} style={{ borderColor: '#fd6100' }}>
      <strong>Connect OneDrive first.</strong>{' '}
      <span className={w.muted}>
        Add the delegated <strong>Files.ReadWrite</strong> permission to your Microsoft app registration, then Settings → Email → <em>Reconnect for OneDrive</em> and accept file access.
        Until then clients see “text or email your videos for now”.
      </span>
      <div style={{ marginTop: 10 }}><Link href="/admin/settings?tab=email" className={`${p.btn} ${p.btnSmall} ${p.btnPrimary}`}>Open Settings → Email</Link></div>
    </div>
  );
}

function Thumb({ media, name, mime, square = false }: { media: ContentMedia | null | undefined; name: string; mime: string | null; square?: boolean }) {
  const video = kindOf(mime, name) === 'video';
  return (
    <div style={{ position: 'relative', aspectRatio: square ? '1' : '9 / 16', borderRadius: 14, background: '#f2f2f2', overflow: 'hidden', display: 'grid', placeItems: 'center' }}>
      {media?.thumb
        ? <img src={media.thumb} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
        : <span aria-hidden style={{ fontSize: 24 }}>{video ? '🎬' : '📷'}</span>}
    </div>
  );
}

export default function ContentClient({ clientId, base = '/admin/content', app = false }: { clientId: string; base?: string; app?: boolean }) {
  const { notify, openContact, contacts } = useCrm();
  const [data, setData] = useState<Detail | null>(null);
  const [error, setError] = useState('');
  const [step, setStep] = useState<Step | null>(null);
  const [watching, setWatching] = useState<{ file: Media; clip?: ContentUpload } | null>(null);
  const [focus, setFocus] = useState<string | null>(() => (typeof window !== 'undefined' ? new URLSearchParams(window.location.search).get('post') : null));
  const [starting, setStarting] = useState<string[] | null>(null);

  const load = useCallback(async () => {
    try {
      const d = await apiGet<Detail>(`/api/admin/content/${clientId}`);
      setData(d); setError('');
      writeCache(`thrive-studio-${clientId}`, d);
    } catch (e) { setError(e instanceof Error ? e.message : 'Could not load'); }
  }, [clientId]);
  useEffect(() => {
    // What this device loaded last time, at once; then the fresh copy.
    const cached = readCache<Detail>(`thrive-studio-${clientId}`);
    if (cached) void Promise.resolve().then(() => setData((cur) => cur ?? cached));
    apiGet<Detail>(`/api/admin/content/${clientId}`)
      .then((d) => { setData(d); writeCache(`thrive-studio-${clientId}`, d); })
      .catch((e) => setError(e instanceof Error ? e.message : 'Could not load'));
    // Back from CapCut / Finder: pick up what was exported into the folders.
    const onBack = () => { if (document.visibilityState === 'visible') void load(); };
    document.addEventListener('visibilitychange', onBack);
    return () => document.removeEventListener('visibilitychange', onBack);
  }, [clientId, load]);

  const contact = contacts?.find((x) => x.portal_client_id === clientId) ?? null;
  const name = data ? firstName(data.client.name) : 'them';

  const counts = useMemo(() => {
    const posts = data?.posts ?? [];
    const by = (...st: PostStatus[]) => posts.filter((x) => st.includes(x.status)).length;
    return {
      clips: data?.uploads.filter((u) => u.status === 'new').length ?? 0,
      editing: by('draft', 'changes'),
      changes: by('changes'),
      sent: by('sent'),
      approved: by('approved'),
      posted: by('posted'),
    };
  }, [data]);

  // Open on what needs her: changes asked, then new clips, then edits in progress, then posting.
  const focusPost = data?.posts.find((x) => x.id === focus);
  const auto: Step = focusPost
    ? (focusPost.status === 'draft' || focusPost.status === 'changes' ? 'editing' : focusPost.status)
    : counts.changes ? 'editing' : counts.clips ? 'clips' : counts.editing ? 'editing' : counts.approved ? 'approved' : counts.sent ? 'sent' : 'clips';
  const current = step ?? auto;

  async function startEdit(ids: string[], title: string, project: string | null) {
    const r = await apiSend<{ id: string }>(`/api/admin/content/${clientId}`, 'POST', { action: 'start_edit', title, source_ids: ids, project_id: project });
    setStarting(null);
    notify(ids.length ? `Edit started: ${ids.length} ${ids.length === 1 ? 'clip' : 'clips'} moved into its folder` : 'Edit started');
    setFocus(r.id);
    setStep('editing');
    await load();
  }

  async function skipClips(ids: string[], status: 'skipped' | 'new') {
    setData((d) => d && { ...d, uploads: d.uploads.map((u) => (ids.includes(u.id) ? { ...u, status } : u)) });
    try { await Promise.all(ids.map((id) => apiSend(`/api/admin/content/uploads/${id}`, 'PATCH', { status }))); }
    catch (e) { notify(e instanceof Error ? e.message : 'Could not save', 'error'); void load(); }
  }

  const STEPS: { key: Step; num: number; label: string; count: string; hot: boolean }[] = [
    { key: 'clips', num: 1, label: 'New clips', count: counts.clips ? `${counts.clips} new` : 'Nothing new', hot: counts.clips > 0 },
    { key: 'editing', num: 2, label: 'Editing', count: counts.changes ? `${counts.changes} to change` : counts.editing ? `${counts.editing} in progress` : 'None', hot: counts.changes > 0 },
    { key: 'sent', num: 3, label: `With ${name}`, count: counts.sent ? `${counts.sent} waiting` : 'None', hot: false },
    { key: 'approved', num: 4, label: 'Ready to post', count: counts.approved ? `${counts.approved} approved` : 'None', hot: counts.approved > 0 },
    { key: 'posted', num: 5, label: 'Posted', count: String(counts.posted), hot: false },
  ];

  return (
    <div className={`${w.page} ${s.page}`}>
      <div className={w.head}>
        <div>
          <p className={w.sub} style={{ margin: '0 0 4px' }}><Link href={base} style={{ color: 'inherit' }}>← All clients</Link></p>
          <h1 className={w.title}>{data?.client.name ?? 'Loading…'}{data?.client.company ? <span className={w.muted} style={{ fontSize: '0.55em' }}> · {data.client.company}</span> : null}</h1>
        </div>
        <div className={w.headActions}>
          {contact && !app && <button type="button" className={p.btn} onClick={() => openContact(contact.id, null, 'projects')}>Open client</button>}
          {data?.folder?.web_url && <a href={data.folder.web_url} target="_blank" rel="noreferrer" className={p.btn}>Their OneDrive folder</a>}
        </div>
      </div>

      {error && <p style={{ color: '#e50586' }}>{error}</p>}
      {data && !data.ready && <OneDriveOff />}

      {data && (
        <>
          <nav className={s.steps} aria-label="Steps">
            {STEPS.map((st) => (
              <button key={st.key} type="button" aria-current={current === st.key ? 'step' : undefined}
                className={`${s.step} ${current === st.key ? s.stepOn : ''} ${st.hot ? s.stepHot : ''}`} onClick={() => setStep(st.key)}>
                <span className={s.stepNum}>{st.num}</span>
                <span className={s.stepName}>{st.label}</span>
                <span className={s.stepCount}>{st.count}</span>
              </button>
            ))}
          </nav>

          {current === 'clips' && (
            <Clips data={data} onWatch={(u) => setWatching({ file: { name: u.file_name, mime: u.mime, media: u.media }, clip: u })}
              onStart={(ids) => setStarting(ids)} onSkip={skipClips} />
          )}
          {current === 'editing' && (
            <Editing data={data} clientId={clientId} focus={focus} reload={load} name={name}
              onWatch={(f) => setWatching({ file: f })} onStartBlank={() => setStarting([])} />
          )}
          {(current === 'sent' || current === 'approved' || current === 'posted') && (
            <Further data={data} clientId={clientId} status={current} focus={focus} reload={load} name={name}
              onWatch={(f) => setWatching({ file: f })} />
          )}
        </>
      )}

      {watching && (
        <Watch file={watching.file} onClose={() => setWatching(null)}>
          {watching.clip && watching.clip.status !== 'skipped' && (
            <>
              <button type="button" className={`${p.btn} ${p.btnPrimary}`} onClick={() => { setStarting([watching.clip!.id]); setWatching(null); }}>Start an edit with this</button>
              <button type="button" className={p.btn} onClick={() => { void skipClips([watching.clip!.id], 'skipped'); setWatching(null); }}>Skip it</button>
            </>
          )}
        </Watch>
      )}
      {starting && data && (
        <StartEdit data={data} ids={starting} onClose={() => setStarting(null)} onStart={startEdit} />
      )}
    </div>
  );
}

// ------------------------------------------------------------ 1 new clips

function Clips({ data, onWatch, onStart, onSkip }: {
  data: Detail; onWatch: (u: ContentUpload) => void; onStart: (ids: string[]) => void; onSkip: (ids: string[], status: 'skipped' | 'new') => void;
}) {
  const [filter, setFilter] = useState<'new' | 'all' | 'skipped'>(() => (data.uploads.some((u) => u.status === 'new') ? 'new' : 'all'));
  const [picked, setPicked] = useState<string[]>([]);
  const postOf = useMemo(() => {
    const m = new Map<string, string>();
    for (const post of data.posts) for (const id of post.source_ids) m.set(id, post.title);
    return m;
  }, [data.posts]);
  const shown = data.uploads.filter((u) => (filter === 'new' ? u.status === 'new' : filter === 'skipped' ? u.status === 'skipped' : u.status !== 'skipped'));
  const groups = useMemo(() => {
    const out: { batch: string; at: string; note: string | null; items: ContentUpload[] }[] = [];
    for (const u of shown) {
      const g = out.find((x) => x.batch === u.batch_id);
      if (g) g.items.push(u); else out.push({ batch: u.batch_id, at: u.created_at, note: u.note, items: [u] });
    }
    return out;
  }, [shown]);
  const n = (f: 'new' | 'skipped') => data.uploads.filter((u) => u.status === f).length;

  return (
    <div>
      <p className={s.hint}>
        Tap the clips that go together in one post, then <strong>Start an edit</strong>. They move into that post’s own folder in OneDrive, ready to open in CapCut or Edits. Tap ▶ to watch one first.
      </p>
      <div className={p.filters} style={{ marginBottom: 14 }}>
        {([['new', `New (${n('new')})`], ['all', 'Everything'], ['skipped', `Skipped (${n('skipped')})`]] as const).map(([k, label]) => (
          <button key={k} type="button" className={`${p.filterChip} ${filter === k ? p.filterChipOn : ''}`} onClick={() => { setFilter(k); setPicked([]); }}>{label}</button>
        ))}
      </div>

      {!data.uploads.length && (
        <div className={w.empty}>Nothing yet. They send videos and photos from the Thrive Content app (thrivecreativestudios.org/send) or Send Content in their portal. You get an email and a text when they do.</div>
      )}
      {data.uploads.length > 0 && !shown.length && (
        <div className={w.empty}>{filter === 'new' ? 'You’re caught up: no new clips. See Everything for the ones you’ve used.' : 'Nothing here.'}</div>
      )}

      <div style={{ display: 'grid', gap: 22 }}>
        {groups.map((g) => (
          <section key={g.batch} className={s.batch}>
            <div>
              <strong>{timeOf(g.at)}</strong> <span className={w.muted}>· {g.items.length} {g.items.length === 1 ? 'file' : 'files'}</span>
              {g.items.length > 1 && (
                <button type="button" style={{ marginLeft: 10, fontSize: 13, background: 'none', border: 0, color: '#e50586', cursor: 'pointer', fontWeight: 600 }}
                  onClick={() => { const ids = g.items.map((u) => u.id); setPicked((cur) => (ids.every((id) => cur.includes(id)) ? cur.filter((x) => !ids.includes(x)) : [...new Set([...cur, ...ids])])); }}>
                  {g.items.every((u) => picked.includes(u.id)) ? 'Unpick all' : 'Pick all'}
                </button>
              )}
              {g.note && <p style={{ margin: '6px 0 0', whiteSpace: 'pre-wrap', borderLeft: '3px solid #e50586', paddingLeft: 10 }}>{g.note}</p>}
            </div>
            <div className={s.clipGrid}>
              {g.items.map((u) => {
                const on = picked.includes(u.id);
                const inPost = postOf.get(u.id);
                return (
                  <div key={u.id} className={`${s.clip} ${u.status === 'skipped' ? s.clipDim : ''}`}>
                    <button type="button" className={`${s.clipPick} ${on ? s.clipOn : ''}`} aria-pressed={on} aria-label={`${on ? 'Unpick' : 'Pick'} ${u.file_name}`} onClick={() => setPicked(toggle(picked, u.id))}>
                      <Thumb media={u.media} name={u.file_name} mime={u.mime} />
                      <span className={s.check} aria-hidden>{on ? '✓' : ''}</span>
                    </button>
                    <button type="button" className={s.play} onClick={() => onWatch(u)} aria-label={`Watch ${u.file_name}`}>{u.kind === 'video' ? '▶ Watch' : 'View'}</button>
                    <span className={s.clipMeta}>{inPost ? `In “${inPost}”` : `${sizeLabel(u.size_bytes)}${u.kind === 'video' ? ' video' : ' photo'}`}</span>
                  </div>
                );
              })}
            </div>
          </section>
        ))}
      </div>

      {picked.length > 0 && (
        <div className={s.selectBar}>
          <strong>{picked.length} {picked.length === 1 ? 'clip' : 'clips'} picked</strong>
          <button type="button" className={p.btn} style={{ background: 'transparent', color: '#fff', borderColor: '#555' }} onClick={() => setPicked([])}>Clear</button>
          {filter === 'skipped'
            ? <button type="button" className={p.btn} onClick={() => { onSkip(picked, 'new'); setPicked([]); }}>Bring back</button>
            : <button type="button" className={p.btn} onClick={() => { onSkip(picked, 'skipped'); setPicked([]); }}>Skip</button>}
          <button type="button" className={`${p.btn} ${p.btnPrimary}`} style={{ background: '#e50586', borderColor: '#e50586' }} onClick={() => onStart(picked)}>Start an edit</button>
        </div>
      )}
    </div>
  );
}

function StartEdit({ data, ids, onClose, onStart }: { data: Detail; ids: string[]; onClose: () => void; onStart: (ids: string[], title: string, project: string | null) => Promise<void> }) {
  const [title, setTitle] = useState('');
  const [project, setProject] = useState(data.projects.find((x) => x.social)?.id ?? data.projects[0]?.id ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const clips = data.uploads.filter((u) => ids.includes(u.id));

  async function go(e: React.FormEvent) {
    e.preventDefault();
    if (!title.trim()) return setError('Give it a name, like “Pop-up reel”.');
    setBusy(true); setError('');
    try { await onStart(ids, title.trim(), project || null); }
    catch (err) { setError(err instanceof Error ? err.message : 'Could not start it'); setBusy(false); }
  }

  return (
    <Modal onClose={busy ? () => {} : onClose} label="Start an edit" width={520}>
      <form onSubmit={go} style={{ display: 'grid', gap: 14 }}>
        <h2 className={c.modalTitle} style={{ margin: 0 }}>Start an edit</h2>
        {clips.length > 0 && (
          <div className={s.strip}>
            {clips.map((u) => <Thumb key={u.id} media={u.media} name={u.file_name} mime={u.mime} />)}
          </div>
        )}
        <label>
          <span className={p.label}>What’s the post?</span>
          <input className={p.input} value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Pop-up reel" autoFocus maxLength={160} />
        </label>
        {data.projects.length > 1 && (
          <label>
            <span className={p.label}>Project</span>
            <select className={p.select} value={project} onChange={(e) => setProject(e.target.value)}>
              <option value="">None</option>
              {data.projects.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
            </select>
          </label>
        )}
        <p className={w.muted} style={{ margin: 0, fontSize: 13.5 }}>
          {clips.length
            ? <>Makes a folder for it, <strong>{data.folder?.path ?? `Thrive Content/${data.client.name}`}/Posts/{title.trim() || '…'}</strong>, and moves {clips.length === 1 ? 'this clip' : `these ${clips.length} clips`} into it.</>
            : <>Makes a folder for it, <strong>{data.folder?.path ?? `Thrive Content/${data.client.name}`}/Posts/{title.trim() || '…'}</strong>, for a graphic or anything you make without their clips.</>}
        </p>
        {error && <p style={{ margin: 0, color: '#e50586' }}>{error}</p>}
        <div className={c.modalActions} style={{ margin: 0 }}>
          <button type="button" className={p.btn} disabled={busy} onClick={onClose}>Cancel</button>
          <button type="submit" className={`${p.btn} ${p.btnPrimary}`} disabled={busy}>{busy ? 'Starting…' : 'Start the edit'}</button>
        </div>
      </form>
    </Modal>
  );
}

// ------------------------------------------------------------ 2 editing

function Editing({ data, clientId, focus, reload, name, onWatch, onStartBlank }: {
  data: Detail; clientId: string; focus: string | null; reload: () => Promise<void>; name: string; onWatch: (f: Media) => void; onStartBlank: () => void;
}) {
  const list = data.posts
    .filter((x) => x.status === 'draft' || x.status === 'changes')
    .sort((a, b) => (a.status === 'changes' ? -1 : 0) - (b.status === 'changes' ? -1 : 0));
  return (
    <div style={{ display: 'grid', gap: 18 }}>
      <div style={{ display: 'flex', gap: 12, alignItems: 'start', flexWrap: 'wrap' }}>
        <p className={s.hint} style={{ margin: 0, flex: '1 1 320px' }}>
          Each edit has its own folder with the clips in it. Edit in CapCut or Edits, put the finished file back in the same folder, write the caption, and send it to {name}.
        </p>
        <button type="button" className={p.btn} onClick={onStartBlank}>+ Start an edit without clips</button>
      </div>
      {!list.length && (
        <div className={w.empty}>Nothing being edited. Go to <strong>New clips</strong>, pick the clips for a post and tap Start an edit.</div>
      )}
      {list.map((post) => (
        <EditCard key={post.id} post={post} data={data} clientId={clientId} focused={post.id === focus} reload={reload} name={name} onWatch={onWatch} />
      ))}
    </div>
  );
}

function EditCard({ post, data, clientId, focused, reload, name, onWatch, onCancel }: {
  post: ContentPost; data: Detail; clientId: string; focused: boolean; reload: () => Promise<void>; name: string;
  onWatch: (f: Media) => void; onCancel?: () => void;
}) {
  const { notify } = useCrm();
  const ref = useRef<HTMLDivElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const isPhone = useBrowser(() => window.matchMedia('(pointer: coarse)').matches) ?? false;
  const [title, setTitle] = useState(post.title);
  const [caption, setCaption] = useState(post.caption ?? '');
  const [platforms, setPlatforms] = useState<string[]>(post.platforms.length ? post.platforms : ['Instagram']);
  const [postOn, setPostOn] = useState(post.post_on ?? '');
  const [chosen, setChosen] = useState<string[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [progress, setProgress] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);

  useEffect(() => {
    if (focused) setTimeout(() => ref.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 120);
  }, [focused]);

  const clips = data.uploads.filter((u) => post.source_ids.includes(u.id));
  // The finished files: what's in its folder besides the clips, plus anything already on the post
  // (older posts picked theirs from the Edited folder). With no folder, the Edited folder.
  const found: (EditedFile | (ContentPost['files'][number] & { modified_at?: string | null }))[] = useMemo(() => {
    const own = post.folder_id ? post.found ?? [] : data.edited.filter((e) => !e.in_post || e.in_post === post.id);
    const extra = post.files.filter((f) => !own.some((o) => o.item_id === f.item_id));
    return [...own, ...extra];
  }, [post, data.edited]);
  const picked = chosen ?? (post.files.length ? post.files.map((f) => f.item_id) : post.folder_id ? found.map((f) => f.item_id) : []);
  const fresh = (f: { modified_at?: string | null }) => Boolean(post.sent_at && f.modified_at && f.modified_at > post.sent_at);

  const body = () => ({ title: title.trim() || post.title, caption: caption || null, platforms, post_on: postOn || null, item_ids: picked });

  async function save(send: boolean) {
    if (send && !picked.length) { notify('Add the finished video or photo first (step 2).', 'error'); return; }
    setBusy(send ? 'send' : 'save');
    try {
      const r = await apiSend<{ message: string | null }>(`/api/admin/content/posts/${post.id}`, 'PATCH', { action: 'edit', post: body(), send });
      notify(r.message ?? 'Saved');
      setChosen(null);
      await reload();
      if (send) onCancel?.();
    } catch (e) { notify(e instanceof Error ? e.message : 'Could not save', 'error'); }
    setBusy(null);
  }

  async function remove() {
    if (!window.confirm(`Delete “${post.title}”? Its folder and files stay in OneDrive.`)) return;
    setBusy('delete');
    try { await apiSend(`/api/admin/content/posts/${post.id}`, 'DELETE'); notify('Deleted'); await reload(); }
    catch (e) { notify(e instanceof Error ? e.message : 'Could not delete', 'error'); setBusy(null); }
  }

  async function addClips(ids: string[]) {
    setAdding(false);
    if (!ids.length) return;
    try {
      await apiSend(`/api/admin/content/posts/${post.id}`, 'PATCH', { action: 'edit', post: { source_ids: [...new Set([...post.source_ids, ...ids])] } });
      notify(`${ids.length} ${ids.length === 1 ? 'clip' : 'clips'} moved into the folder`);
      await reload();
    } catch (e) { notify(e instanceof Error ? e.message : 'Could not add them', 'error'); }
  }

  async function upload(files: FileList | null) {
    if (!files?.length) return;
    setBusy('upload');
    const list = Array.from(files).filter((f) => { const problem = contentFileProblem(f); if (problem) notify(problem, 'error'); return !problem; });
    const total = list.reduce((n, f) => n + f.size, 0);
    const sent = new Map<File, number>();
    const show = () => setProgress(`Uploading ${list.length === 1 ? '' : `${list.length} files `}${Math.round(([...sent.values()].reduce((n, x) => n + x, 0) / (total || 1)) * 100)}%`);
    await eachLimit(list, PARALLEL_UPLOADS, async (f) => {
      try {
        show();
        const { upload_url } = await apiSend<{ upload_url: string }>(`/api/admin/content/${clientId}`, 'POST', { action: 'upload_url', post_id: post.id, file: { name: f.name, size: f.size, type: f.type } });
        const headers = await adminHeaders();
        const item = await uploadToOneDrive(f, upload_url, {
          onProgress: (n) => { sent.set(f, n); show(); },
          proxy: async (chunk, range) => {
            const res = await fetch('/api/admin/content/chunk', { method: 'PUT', headers: { ...headers, 'X-Upload-Url': upload_url, 'X-Content-Range': range }, body: chunk });
            const j = (await res.json().catch(() => ({}))) as { data?: { done: boolean; item: { id: string } | null }; error?: string };
            if (!res.ok || !j.data) throw new Error(j.error ?? 'Upload failed');
            return j.data;
          },
        });
        // What she just uploaded is the finished file.
        const id = (item as { id?: string } | null | undefined)?.id;
        if (id) setChosen((cur) => [...new Set([...(cur ?? []), id])]);
      } catch (e) {
        notify(`${f.name}: ${e instanceof Error ? e.message : 'upload failed'}`, 'error');
      }
    });
    setProgress(null);
    setBusy(null);
    if (fileInput.current) fileInput.current.value = '';
    await reload();
  }

  const folderPath = post.folder_path ?? (data.folder ? `${data.folder.path}/Edited` : null);
  const changes = post.status === 'changes';
  const editingSent = post.status === 'sent' || post.status === 'approved';

  const macWay = (
    <div className={s.way}>
      <strong>On your Mac</strong>
      {post.folder_id
        ? <span>In Finder: <strong>OneDrive</strong> → </span>
        : <span>Their clips are in Finder: <strong>OneDrive</strong> → </span>}
      <span className={s.path}>{post.folder_path ?? `${data.folder?.path ?? 'Thrive Content'}/From Them`}</span>
      <span className={w.muted} style={{ fontSize: 13 }}>In CapCut: Import → that folder. Nothing to download.</span>
      <div className={s.row}>
        <button type="button" className={`${p.btn} ${p.btnSmall}`} onClick={() => { void navigator.clipboard?.writeText(post.folder_path ?? ''); notify('Folder path copied'); }} disabled={!post.folder_path}>Copy path</button>
        {(post.folder_url ?? data.folder?.web_url) && <a className={`${p.btn} ${p.btnSmall}`} href={post.folder_url ?? data.folder!.web_url!} target="_blank" rel="noreferrer">Open in OneDrive</a>}
      </div>
    </div>
  );
  const phoneWay = (
    <div className={s.way}>
      <strong>On your phone</strong>
      <span>Save the clips to your camera roll, then open them in CapCut or Edits.</span>
      <SaveButton primary={isPhone} noun="clip" files={clips.map((u) => ({ name: u.file_name, src: u.media?.src, mime: u.mime, size: u.size_bytes }))} />
    </div>
  );

  return (
    <div ref={ref} id={`post-${post.id}`} className={`${s.edit} ${focused ? s.editFocus : ''}`}>
      <div className={s.editHead}>
        <h3>{post.title}</h3>
        {changes && <span className={w.pill} style={{ background: '#fd6100', color: '#0a0a0a' }}>Changes asked</span>}
        {editingSent && <span className={w.pill} style={{ background: '#9409ce', color: '#fff' }}>Changing a sent post</span>}
        {onCancel && <button type="button" className={`${p.btn} ${p.btnSmall}`} onClick={onCancel}>Close</button>}
      </div>
      {changes && post.client_note && (
        <p className={s.changes}><strong>{name} asked:</strong> {post.client_note}<br /><span style={{ fontSize: 13 }}>Export the new version into the same folder; it shows up in step 2 marked New. Tap it to swap it in.</span></p>
      )}

      {/* 1: clips into the editor */}
      <div className={`${s.part} ${clips.length ? s.partDone : ''}`}>
        <span className={s.partNum}>1</span>
        <div className={s.partBody}>
          <h4>Get the clips into CapCut or Edits</h4>
          {clips.length > 0 ? (
            <div className={s.strip}>
              {clips.map((u) => (
                <button key={u.id} type="button" onClick={() => onWatch({ name: u.file_name, mime: u.mime, media: u.media })} aria-label={`Watch ${u.file_name}`} style={{ all: 'unset', cursor: 'pointer', flex: '0 0 84px', width: 84 }}>
                  <Thumb media={u.media} name={u.file_name} mime={u.mime} />
                </button>
              ))}
            </div>
          ) : <p>No clips from {name} in this one.</p>}
          {clips.length > 0
            ? <div className={s.ways}>{isPhone ? <>{phoneWay}{macWay}</> : <>{macWay}{phoneWay}</>}</div>
            : post.folder_path && <p>Its folder: <span className={s.path}>{post.folder_path}</span></p>}
          <div className={s.row}>
            <button type="button" className={`${p.btn} ${p.btnSmall}`} onClick={() => setAdding(true)}>+ Add more of their clips</button>
          </div>
        </div>
      </div>

      {/* 2: the finished file back */}
      <div className={`${s.part} ${picked.length ? s.partDone : ''}`}>
        <span className={s.partNum}>2</span>
        <div className={s.partBody}>
          <h4>Add the finished edit</h4>
          <p>
            {post.folder_id
              ? <>Export it from CapCut into the <strong>same folder</strong> (it shows up here when you come back to this page), or upload it from {isPhone ? 'your camera roll' : 'this computer'}.</>
              : <>Export it into <strong>{folderPath ?? 'their Edited folder'}</strong>, or upload it.</>}
            {' '}Several files make a carousel.
          </p>
          <div className={s.row}>
            <input ref={fileInput} type="file" accept={CONTENT_ACCEPT} multiple hidden onChange={(e) => upload(e.target.files)} />
            <button type="button" className={`${p.btn} ${p.btnSmall} ${!found.length ? p.btnPrimary : ''}`} disabled={!data.ready || busy !== null} onClick={() => fileInput.current?.click()}>
              {busy === 'upload' ? progress ?? 'Uploading…' : isPhone ? 'Upload from my phone' : 'Upload the finished file'}
            </button>
            <button type="button" className={`${p.btn} ${p.btnSmall}`} disabled={busy !== null} onClick={async () => { setBusy('check'); await reload(); setBusy(null); }}>
              {busy === 'check' ? 'Checking…' : 'Check the folder'}
            </button>
          </div>
          {found.length > 0 && (
            <div className={s.found}>
              {found.map((f) => {
                const on = picked.includes(f.item_id);
                return (
                  <button key={f.item_id} type="button" className={`${s.foundItem} ${on ? s.foundOn : ''}`} aria-pressed={on}
                    onClick={() => setChosen(toggle(picked, f.item_id))} title={on ? 'In the post. Tap to take it out.' : 'Tap to use it'}>
                    <Thumb media={f.media} name={f.name} mime={f.mime} />
                    <span className={s.foundLabel}>{fresh(f) && <span className={s.newTag}>New</span>}{on ? `✓ ${picked.length > 1 ? `${picked.indexOf(f.item_id) + 1} · ` : ''}` : ''}{f.name}</span>
                  </button>
                );
              })}
            </div>
          )}
          {found.length > 0 && <p style={{ fontSize: 13 }}>Pink = in the post. Tap to add or take out; the order you tap is the carousel order.</p>}
        </div>
      </div>

      {/* 3: caption and send */}
      <div className={s.part}>
        <span className={s.partNum}>3</span>
        <div className={s.partBody}>
          <h4>Caption, then send it to {name}</h4>
          <label>
            <span className={p.label}>Name</span>
            <input className={p.input} value={title} onChange={(e) => setTitle(e.target.value)} maxLength={160} />
          </label>
          <label>
            <span className={p.label}>Caption</span>
            <textarea className={p.textarea} rows={4} value={caption} onChange={(e) => setCaption(e.target.value)} placeholder="The caption and hashtags they’ll approve" />
          </label>
          <div className={p.filters}>
            {PLATFORMS.map((pl) => (
              <button key={pl} type="button" className={`${p.filterChip} ${platforms.includes(pl) ? p.filterChipOn : ''}`} onClick={() => setPlatforms(toggle(platforms, pl))}>{pl}</button>
            ))}
          </div>
          <label style={{ maxWidth: 260 }}>
            <span className={p.label}>Going up on (optional)</span>
            <input type="date" className={p.input} value={postOn} onChange={(e) => setPostOn(e.target.value)} />
          </label>
          <div className={s.row} style={{ marginTop: 4 }}>
            <button type="button" className={`${p.btn} ${p.btnPrimary}`} disabled={busy !== null} onClick={() => save(true)}>
              {busy === 'send' ? 'Sending…' : changes || editingSent ? `Send the update to ${name}` : `Send to ${name} for approval`}
            </button>
            <button type="button" className={p.btn} disabled={busy !== null} onClick={() => save(false)}>{busy === 'save' ? 'Saving…' : 'Save for later'}</button>
            {!editingSent && <button type="button" className={`${p.btn} ${p.btnDanger}`} disabled={busy !== null} onClick={remove} style={{ marginLeft: 'auto' }}>Delete</button>}
          </div>
          <p style={{ fontSize: 13 }}>{name} gets an email (and a text if they said yes to texts) with a link to watch it and approve it or ask for changes.</p>
        </div>
      </div>

      {adding && <ClipPicker data={data} exclude={post.source_ids} onClose={() => setAdding(false)} onPick={addClips} />}
    </div>
  );
}

function ClipPicker({ data, exclude, onClose, onPick }: { data: Detail; exclude: string[]; onClose: () => void; onPick: (ids: string[]) => void }) {
  const [picked, setPicked] = useState<string[]>([]);
  const list = data.uploads.filter((u) => !exclude.includes(u.id) && u.status !== 'skipped');
  return (
    <Modal onClose={onClose} label="Add clips" width={640}>
      <h2 className={c.modalTitle} style={{ marginTop: 0 }}>Add more of their clips</h2>
      {!list.length ? <p className={w.muted}>No other clips.</p> : (
        <div className={s.clipGrid} style={{ maxHeight: '60dvh', overflowY: 'auto', padding: 4 }}>
          {list.map((u) => {
            const on = picked.includes(u.id);
            return (
              <div key={u.id} className={s.clip}>
                <button type="button" className={`${s.clipPick} ${on ? s.clipOn : ''}`} aria-pressed={on} onClick={() => setPicked(toggle(picked, u.id))} aria-label={u.file_name}>
                  <Thumb media={u.media} name={u.file_name} mime={u.mime} />
                  <span className={s.check} aria-hidden>{on ? '✓' : ''}</span>
                </button>
                <span className={s.clipMeta}>{shortDay(u.created_at)}</span>
              </div>
            );
          })}
        </div>
      )}
      <div className={c.modalActions}>
        <button type="button" className={p.btn} onClick={onClose}>Cancel</button>
        <button type="button" className={`${p.btn} ${p.btnPrimary}`} disabled={!picked.length} onClick={() => onPick(picked)}>Add {picked.length || ''}</button>
      </div>
    </Modal>
  );
}

// ------------------------------------------------------------ 3–5 with them, ready to post, posted

function Further({ data, clientId, status, focus, reload, name, onWatch }: {
  data: Detail; clientId: string; status: 'sent' | 'approved' | 'posted'; focus: string | null; reload: () => Promise<void>; name: string; onWatch: (f: Media) => void;
}) {
  const [changing, setChanging] = useState<string | null>(null);
  const list = data.posts.filter((x) => x.status === status);
  const hint = {
    sent: `Waiting on ${name}. They approve it or ask for changes in their app or portal; you get an email and a text either way.`,
    approved: 'Approved. Copy the caption, get the file onto your phone, post it, then mark it posted.',
    posted: 'Done and posted.',
  }[status];
  return (
    <div style={{ display: 'grid', gap: 12 }}>
      <p className={s.hint}>{hint}</p>
      {!list.length && <div className={w.empty}>{status === 'sent' ? `Nothing waiting on ${name}.` : status === 'approved' ? 'Nothing approved waiting to go up.' : 'Nothing posted yet.'}</div>}
      {list.map((post) => changing === post.id
        ? <EditCard key={post.id} post={post} data={data} clientId={clientId} focused reload={reload} name={name} onWatch={onWatch} onCancel={() => setChanging(null)} />
        : <PostRow key={post.id} post={post} focused={post.id === focus} reload={reload} name={name} onWatch={onWatch} onChange={() => setChanging(post.id)} />)}
    </div>
  );
}

function PostRow({ post, focused, reload, name, onWatch, onChange }: {
  post: ContentPost; focused: boolean; reload: () => Promise<void>; name: string; onWatch: (f: Media) => void; onChange: () => void;
}) {
  const { notify } = useCrm();
  const [busy, setBusy] = useState(false);
  const [posting, setPosting] = useState(false);
  const [url, setUrl] = useState('');

  async function act(b: unknown, done: string) {
    setBusy(true);
    try {
      const r = await apiSend<{ message: string | null }>(`/api/admin/content/posts/${post.id}`, 'PATCH', b);
      notify(r.message ?? done);
      setPosting(false);
      await reload();
    } catch (e) { notify(e instanceof Error ? e.message : 'Could not save', 'error'); }
    setBusy(false);
  }
  async function remove() {
    if (!window.confirm(`Delete “${post.title}”? Its files stay in OneDrive.`)) return;
    setBusy(true);
    try { await apiSend(`/api/admin/content/posts/${post.id}`, 'DELETE'); notify('Deleted'); await reload(); }
    catch (e) { notify(e instanceof Error ? e.message : 'Could not delete', 'error'); }
    setBusy(false);
  }
  const first = post.files[0];
  return (
    <div id={`post-${post.id}`} className={`${w.card} ${s.postRow}`} style={{ outline: focused ? '3px solid #e50586' : undefined }}>
      <div style={{ display: 'grid', gap: 6 }}>
        {first && (
          <button type="button" onClick={() => onWatch(first)} aria-label={`Watch ${first.name}`} style={{ all: 'unset', cursor: 'pointer', display: 'block' }}>
            <Thumb media={first.media} name={first.name} mime={first.mime} />
          </button>
        )}
        {post.files.length > 1 && <span className={w.muted} style={{ fontSize: 12 }}>+{post.files.length - 1} more</span>}
      </div>
      <div style={{ display: 'grid', gap: 8, minWidth: 0 }}>
        <strong style={{ fontSize: 17 }}>{post.title}</strong>
        <span className={w.muted} style={{ fontSize: 13.5 }}>
          {[post.platforms.join(', ') || null, post.post_on ? `Going up ${longDay(post.post_on)}` : null, post.status === 'sent' && post.sent_at ? `Sent ${timeOf(post.sent_at)}` : null, post.approved_at && post.status === 'approved' ? `Approved ${shortDay(post.approved_at)}` : null, post.posted_at ? `Posted ${shortDay(post.posted_at)}` : null].filter(Boolean).join(' · ')}
        </span>
        {post.caption && <p style={{ margin: 0, whiteSpace: 'pre-wrap', fontSize: 14 }}>{post.caption}</p>}
        {post.client_note && post.status === 'approved' && (
          <p style={{ margin: 0, whiteSpace: 'pre-wrap', borderLeft: '3px solid #0cf574', paddingLeft: 10 }}><strong>{name} said:</strong> {post.client_note}</p>
        )}
        {post.post_url && <a href={post.post_url} target="_blank" rel="noreferrer" style={{ fontSize: 14 }}>See the live post</a>}
        {posting ? (
          <div className={s.row}>
            <input className={p.input} style={{ flex: '1 1 220px' }} value={url} onChange={(e) => setUrl(e.target.value)} placeholder="Link to the post (optional)" />
            <button type="button" className={`${p.btn} ${p.btnPrimary}`} disabled={busy} onClick={() => act({ action: 'posted', post_url: url.trim() || null }, 'Marked posted')}>Mark posted</button>
            <button type="button" className={p.btn} onClick={() => setPosting(false)}>Back</button>
          </div>
        ) : (
          <div className={s.row}>
            {post.status === 'approved' && (
              <>
                {post.caption && <button type="button" className={`${p.btn} ${p.btnSmall}`} onClick={() => { void navigator.clipboard?.writeText(post.caption ?? ''); notify('Caption copied'); }}>Copy caption</button>}
                <SaveButton noun="file" files={post.files.map((f) => ({ name: f.name, src: f.media?.src, mime: f.mime, size: f.size }))} />
                <button type="button" className={`${p.btn} ${p.btnSmall} ${p.btnPrimary}`} disabled={busy} onClick={() => setPosting(true)}>Mark posted</button>
              </>
            )}
            {post.status === 'sent' && (
              <>
                <button type="button" className={`${p.btn} ${p.btnSmall}`} disabled={busy} onClick={() => act({ action: 'send' }, 'Reminded')}>Remind {name}</button>
                <button type="button" className={`${p.btn} ${p.btnSmall}`} disabled={busy} onClick={() => setPosting(true)}>Mark posted</button>
              </>
            )}
            {post.status !== 'posted' && <button type="button" className={`${p.btn} ${p.btnSmall}`} disabled={busy} onClick={onChange}>Change it</button>}
            <button type="button" className={`${p.btn} ${p.btnSmall} ${p.btnDanger}`} disabled={busy} onClick={remove}>Delete</button>
          </div>
        )}
        {post.history.length > 1 && (
          <details>
            <summary className={w.muted} style={{ cursor: 'pointer', fontSize: 13 }}>History</summary>
            <ul style={{ margin: '6px 0 0', paddingLeft: 18, fontSize: 13 }}>
              {post.history.map((h, i) => (
                <li key={i}>{timeOf(h.at)}: {h.by === 'client' ? name : 'You'} {h.action}{h.note ? ` — “${h.note}”` : ''}</li>
              ))}
            </ul>
          </details>
        )}
      </div>
    </div>
  );
}

// ------------------------------------------------------------ shared

function Modal({ onClose, label, width, children }: { onClose: () => void; label: string; width: number; children: React.ReactNode }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <>
      <div className={c.backdrop} onClick={onClose} style={{ zIndex: 60 }} />
      <div className={c.modal} role="dialog" aria-modal="true" aria-label={label} style={{ zIndex: 61, width: `min(${width}px, calc(100vw - 24px))`, maxHeight: 'calc(100dvh - 32px)', overflowY: 'auto' }}>
        {children}
      </div>
    </>
  );
}

function Watch({ file, onClose, children }: { file: Media; onClose: () => void; children?: React.ReactNode }) {
  const video = kindOf(file.mime, file.name) === 'video';
  return (
    <Modal onClose={onClose} label={file.name} width={460}>
      <div style={{ display: 'grid', gap: 10 }}>
        <div style={{ background: '#0a0a0a', borderRadius: 16, overflow: 'hidden', display: 'grid', placeItems: 'center', minHeight: 240 }}>
          {video && file.media?.src
            ? <video src={file.media.src} poster={file.media.thumb ?? undefined} controls autoPlay playsInline style={{ width: '100%', maxHeight: '68dvh' }} />
            : file.media?.thumb
              ? <img src={file.media.thumb} alt={file.name} style={{ width: '100%', maxHeight: '68dvh', objectFit: 'contain' }} />
              : <span style={{ color: '#fff', padding: 24 }}>No preview. Open it in OneDrive.</span>}
        </div>
        <span className={w.muted} style={{ fontSize: 13, wordBreak: 'break-word' }}>{file.name}</span>
        <div className={s.row} style={{ justifyContent: 'flex-end' }}>
          {children}
          {file.media?.src && <SaveButton noun="clip" small={false} files={[{ name: file.name, src: file.media.src, mime: file.mime }]} />}
          {file.media?.web_url && <a href={file.media.web_url} target="_blank" rel="noreferrer" className={p.btn}>Open in OneDrive</a>}
          <button type="button" className={p.btn} onClick={onClose}>Close</button>
        </div>
      </div>
    </Modal>
  );
}

// ------------------------------------------------------------ save to this phone

/**
 * On a phone: tap 1 downloads (with progress), tap 2 opens the share sheet,
 * where Save Video puts them in the camera roll (the sheet only opens straight
 * after a tap, so it can't wait for a long download). On a computer: a download.
 */
function SaveButton({ files, noun, primary = false, small = true }: { files: SaveFile[]; noun: string; primary?: boolean; small?: boolean }) {
  const { notify } = useCrm();
  const phone = useBrowser(canShareFiles) ?? false;
  const [state, setState] = useState<'idle' | 'getting' | 'ready' | 'saved'>('idle');
  const [share, setShare] = useState(0);
  const [ready, setReady] = useState<File[] | null>(null);
  const n = files.length;
  const what = n === 1 ? noun : `${n} ${noun}s`;
  const cls = `${p.btn} ${small ? p.btnSmall : ''} ${primary || state === 'ready' ? p.btnPrimary : ''}`;
  if (!n) return null;

  async function get() {
    setState('getting'); setShare(0);
    try {
      const out = await prepareFiles(files, setShare);
      setReady(out);
      setState('ready');
    } catch (e) {
      notify(e instanceof Error ? e.message : 'Could not get them', 'error');
      setState('idle');
    }
  }
  async function save() {
    if (!ready) return;
    try {
      const r = await shareFiles(ready);
      if (r === 'shared') { setState('saved'); setReady(null); notify(`Saved. Open ${n === 1 ? 'it' : 'them'} in CapCut or Edits from your camera roll.`); }
    } catch (e) {
      notify(e instanceof Error ? e.message : 'Could not save', 'error');
    }
  }

  if (!phone) {
    return <button type="button" className={cls} onClick={() => { void downloadFiles(files); notify('Downloading'); }}>Download {n === 1 ? `the ${noun}` : what}</button>;
  }
  if (state === 'getting') {
    return (
      <button type="button" className={cls} disabled style={{ position: 'relative', overflow: 'hidden' }}>
        <span aria-hidden style={{ position: 'absolute', inset: 0, width: `${Math.round(share * 100)}%`, background: 'rgba(229,5,134,.25)' }} />
        <span style={{ position: 'relative' }}>Getting {what}… {Math.round(share * 100)}%</span>
      </button>
    );
  }
  if (state === 'ready') {
    return <button type="button" className={cls} onClick={save} style={{ background: '#e50586', borderColor: '#e50586' }}>Tap to save {what} to camera roll</button>;
  }
  return <button type="button" className={cls} onClick={get}>{state === 'saved' ? `Saved ✓ · Save again` : `Save ${what} to this phone`}</button>;
}
