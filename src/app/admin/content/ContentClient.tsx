'use client';

// One client's content (094). Three tabs:
// - From them: what they sent (thumbnails; tap to watch, star, mark Using /
//   Used / Skip, open in OneDrive) grouped by each send with their note.
// - Edited: the files in OneDrive → Thrive Content/<client>/Edited, where
//   CapCut / Edits exports go; each one can be sent for approval.
// - Posts: drafts, waiting on them, changes asked, approved, posted.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import w from '../crm/workspace.module.css';
import p from '../proposals/proposals.module.css';
import c from '../crm/crm.module.css';
import s from './content.module.css';
import { apiGet, apiSend } from '../proposals/adminApi';
import { adminHeaders } from '@/lib/adminSession';
import { useCrm } from '../crm/CrmContext';
import { uploadToOneDrive } from '@/lib/oneDriveUpload';
import {
  ADMIN_UPLOAD_LABEL, CONTENT_ACCEPT, PLATFORMS, POST_LABEL, contentFileProblem, kindOf, sizeLabel,
  type ContentMedia, type ContentPost, type ContentUpload, type EditedFile, type PostStatus, type UploadStatus,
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

type Tab = 'from' | 'edited' | 'posts';

const shortDay = (d: string) => new Date(d).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
const longDay = (d: string) => new Date(d.length === 10 ? `${d}T12:00:00` : d).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
const timeOf = (d: string) => new Date(d).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });

const UPLOAD_PILL: Record<UploadStatus, React.CSSProperties> = {
  uploading: { background: '#0a0a0a', color: '#fff' },
  new: { background: '#e50586', color: '#fff' },
  using: { background: '#3943b7', color: '#fff' },
  used: { background: '#0cf574', color: '#0a0a0a' },
  skipped: { background: '#0a0a0a', color: '#fff' },
  failed: { background: '#fd6100', color: '#0a0a0a' },
};
const POST_PILL: Record<PostStatus, React.CSSProperties> = {
  draft: { background: '#0a0a0a', color: '#fff' },
  sent: { background: '#9409ce', color: '#fff' },
  changes: { background: '#fd6100', color: '#0a0a0a' },
  approved: { background: '#0cf574', color: '#0a0a0a' },
  posted: { background: '#3943b7', color: '#fff' },
};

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

function Thumb({ media, name, mime, size = 'md' }: { media: ContentMedia | null | undefined; name: string; mime: string | null; size?: 'md' | 'sm' }) {
  const video = kindOf(mime, name) === 'video';
  return (
    <div style={{ position: 'relative', aspectRatio: size === 'sm' ? '1' : '9 / 16', borderRadius: 14, background: '#f2f2f2', overflow: 'hidden', display: 'grid', placeItems: 'center' }}>
      {media?.thumb
        ? <img src={media.thumb} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
        : <span aria-hidden style={{ fontSize: 26 }}>{video ? '🎬' : '📷'}</span>}
      {video && media?.thumb && (
        <span aria-hidden style={{ position: 'absolute', inset: 'auto auto 8px 8px', background: 'rgba(0,0,0,.7)', color: '#fff', borderRadius: 999, padding: '2px 8px', fontSize: 11, fontWeight: 700 }}>▶ Video</span>
      )}
    </div>
  );
}

export default function ContentClient({ clientId, base = '/admin/content', app = false }: { clientId: string; base?: string; app?: boolean }) {
  const { notify, openContact, contacts } = useCrm();
  const [data, setData] = useState<Detail | null>(null);
  const [error, setError] = useState('');
  const [tab, setTab] = useState<Tab>(() => (typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('post') ? 'posts' : 'from'));
  const [viewing, setViewing] = useState<ContentUpload | null>(null);
  const [composer, setComposer] = useState<{ post?: ContentPost; items?: string[]; sources?: string[] } | null>(null);
  const [settingUp, setSettingUp] = useState(false);
  const [preview, setPreview] = useState<PreviewFile | null>(null);

  const load = useCallback(async () => {
    try { setData(await apiGet<Detail>(`/api/admin/content/${clientId}`)); setError(''); }
    catch (e) { setError(e instanceof Error ? e.message : 'Could not load'); }
  }, [clientId]);
  useEffect(() => {
    apiGet<Detail>(`/api/admin/content/${clientId}`)
      .then((d) => setData(d))
      .catch((e) => setError(e instanceof Error ? e.message : 'Could not load'));
  }, [clientId]);

  const contact = contacts?.find((x) => x.portal_client_id === clientId) ?? null;

  async function setUpFolder() {
    setSettingUp(true);
    try {
      await apiSend(`/api/admin/content/${clientId}`, 'POST', { action: 'setup_folder' });
      notify('Folder made in OneDrive → Thrive Content');
      await load();
    } catch (e) { notify(e instanceof Error ? e.message : 'Could not make the folder', 'error'); }
    setSettingUp(false);
  }

  async function patchUpload(u: ContentUpload, patch: Partial<Pick<ContentUpload, 'status' | 'favorite' | 'admin_note'>>) {
    setData((d) => d && { ...d, uploads: d.uploads.map((x) => (x.id === u.id ? { ...x, ...patch } : x)) });
    setViewing((v) => (v && v.id === u.id ? { ...v, ...patch } : v));
    try { await apiSend(`/api/admin/content/uploads/${u.id}`, 'PATCH', patch); }
    catch (e) { notify(e instanceof Error ? e.message : 'Could not save', 'error'); void load(); }
  }

  const newCount = data?.uploads.filter((u) => u.status === 'new').length ?? 0;
  const freshEdited = data?.edited.filter((f) => !f.in_post).length ?? 0;
  const answered = data?.posts.filter((x) => x.status === 'changes' || x.status === 'approved').length ?? 0;

  return (
    <div className={`${w.page} ${s.page}`}>
      <div className={w.head}>
        <div>
          <p className={w.sub} style={{ margin: '0 0 4px' }}><Link href={base} style={{ color: 'inherit' }}>← All clients</Link></p>
          <h1 className={w.title}>{data?.client.name ?? 'Loading…'}{data?.client.company ? <span className={w.muted} style={{ fontSize: '0.55em' }}> · {data.client.company}</span> : null}</h1>
          {data?.folder && <p className={w.sub}>OneDrive → {data.folder.path}</p>}
        </div>
        <div className={w.headActions}>
          {contact && !app && <button type="button" className={p.btn} onClick={() => openContact(contact.id, null, 'projects')}>Open client</button>}
          {data?.folder?.web_url && <a href={data.folder.web_url} target="_blank" rel="noreferrer" className={p.btn}>Open in OneDrive</a>}
          {data?.ready && !data.folder && <button type="button" className={p.btn} disabled={settingUp} onClick={setUpFolder}>{settingUp ? 'Making…' : 'Make their OneDrive folder'}</button>}
          {data?.ready && <button type="button" className={`${p.btn} ${p.btnPrimary}`} onClick={() => setComposer({})}>New post</button>}
        </div>
      </div>

      {error && <p style={{ color: '#e50586' }}>{error}</p>}
      {data && !data.ready && <OneDriveOff />}

      {data && (
        <>
          <div className={`${w.tabs} ${s.tabs}`} role="tablist">
            <button type="button" role="tab" aria-selected={tab === 'from'} className={`${w.tab} ${tab === 'from' ? w.tabOn : ''}`} onClick={() => setTab('from')}>
              From them{newCount ? ` · ${newCount} new` : ''}
            </button>
            <button type="button" role="tab" aria-selected={tab === 'edited'} className={`${w.tab} ${tab === 'edited' ? w.tabOn : ''}`} onClick={() => setTab('edited')}>
              Edited{freshEdited ? ` · ${freshEdited} to send` : ''}
            </button>
            <button type="button" role="tab" aria-selected={tab === 'posts'} className={`${w.tab} ${tab === 'posts' ? w.tabOn : ''}`} onClick={() => setTab('posts')}>
              Posts{answered ? ` · ${answered} answered` : ''}
            </button>
          </div>

          {tab === 'from' && <FromThem data={data} onOpen={setViewing} onStar={(u) => patchUpload(u, { favorite: !u.favorite })} />}
          {tab === 'edited' && <Edited data={data} clientId={clientId} reload={load} onSend={(f) => setComposer({ items: [f.item_id] })} openPost={() => setTab('posts')} />}
          {tab === 'posts' && <Posts data={data} reload={load} onEdit={(post) => setComposer({ post })} onPreview={setPreview} />}
        </>
      )}

      {viewing && data && (
        <Viewer upload={viewing} onClose={() => setViewing(null)} onPatch={(patch) => patchUpload(viewing, patch)}
          onMakePost={() => { setComposer({ sources: [viewing.id] }); setViewing(null); }} />
      )}
      {preview && <Preview file={preview} onClose={() => setPreview(null)} />}
      {composer && data && (
        <Composer data={data} clientId={clientId} initial={composer} onClose={() => setComposer(null)}
          onDone={async (message) => { setComposer(null); notify(message); setTab('posts'); await load(); }} />
      )}
    </div>
  );
}

// ------------------------------------------------------------ from them

function FromThem({ data, onOpen, onStar }: { data: Detail; onOpen: (u: ContentUpload) => void; onStar: (u: ContentUpload) => void }) {
  const [filter, setFilter] = useState<'all' | UploadStatus | 'starred'>('all');
  const shown = data.uploads.filter((u) => (filter === 'all' ? u.status !== 'skipped' : filter === 'starred' ? u.favorite : u.status === filter));
  // Grouped by each send, newest first, with their note.
  const groups = useMemo(() => {
    const out: { batch: string; at: string; note: string | null; items: ContentUpload[] }[] = [];
    for (const u of shown) {
      const g = out.find((x) => x.batch === u.batch_id);
      if (g) g.items.push(u); else out.push({ batch: u.batch_id, at: u.created_at, note: u.note, items: [u] });
    }
    return out;
  }, [shown]);
  const count = (f: UploadStatus) => data.uploads.filter((u) => u.status === f).length;

  return (
    <div style={{ display: 'grid', gap: 16 }}>
      <div className={p.filters}>
        {([['all', 'All'], ['new', `New (${count('new')})`], ['using', `Using (${count('using')})`], ['used', `Used (${count('used')})`], ['skipped', `Skipped (${count('skipped')})`], ['starred', '★ Starred']] as const).map(([k, label]) => (
          <button key={k} type="button" className={`${p.filterChip} ${filter === k ? p.filterChipOn : ''}`} onClick={() => setFilter(k)}>{label}</button>
        ))}
      </div>
      {!data.uploads.length && (
        <div className={w.empty}>Nothing yet. They send videos and photos from <strong>Send Content</strong> in their portal; you’ll get an email and a text, and the files land in their OneDrive folder.</div>
      )}
      {data.uploads.length > 0 && !shown.length && <div className={w.empty}>Nothing here.</div>}
      {groups.map((g) => (
        <div key={g.batch} className={w.card} style={{ display: 'grid', gap: 12 }}>
          <div>
            <strong>{timeOf(g.at)}</strong> <span className={w.muted}>· {g.items.length} {g.items.length === 1 ? 'file' : 'files'}</span>
            {g.note && <p style={{ margin: '6px 0 0', whiteSpace: 'pre-wrap', borderLeft: '3px solid #e50586', paddingLeft: 10 }}>{g.note}</p>}
          </div>
          <div style={{ display: 'grid', gap: 12, gridTemplateColumns: 'repeat(auto-fill, minmax(130px, 1fr))' }}>
            {g.items.map((u) => (
              <div key={u.id} style={{ display: 'grid', gap: 6, minWidth: 0 }}>
                <button type="button" onClick={() => onOpen(u)} style={{ all: 'unset', cursor: 'pointer', display: 'block' }} aria-label={`Watch ${u.file_name}`}>
                  <Thumb media={u.media} name={u.file_name} mime={u.mime} />
                </button>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  <span className={w.pill} style={{ ...UPLOAD_PILL[u.status], fontSize: 11 }}>{ADMIN_UPLOAD_LABEL[u.status]}</span>
                  <button type="button" onClick={() => onStar(u)} aria-label={u.favorite ? 'Unstar' : 'Star'} title={u.favorite ? 'Unstar' : 'Star'}
                    style={{ all: 'unset', cursor: 'pointer', marginLeft: 'auto', fontSize: 18, color: u.favorite ? '#fd6100' : '#bbb' }}>★</button>
                </div>
                <span className={w.muted} style={{ fontSize: 12, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{u.file_name} · {sizeLabel(u.size_bytes)}</span>
              </div>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}

function Viewer({ upload: u, onClose, onPatch, onMakePost }: {
  upload: ContentUpload; onClose: () => void; onPatch: (p: Partial<Pick<ContentUpload, 'status' | 'favorite' | 'admin_note'>>) => void; onMakePost: () => void;
}) {
  const [note, setNote] = useState(u.admin_note ?? '');
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  const video = kindOf(u.mime, u.file_name) === 'video';
  // A new clip she's opened is one she's looking at: leave it New until she marks it.
  return (
    <>
      <div className={c.backdrop} onClick={onClose} style={{ zIndex: 60 }} />
      <div className={c.modal} role="dialog" aria-modal="true" aria-labelledby="viewer-title" style={{ zIndex: 61, width: 'min(880px, calc(100vw - 32px))' }}>
        <div style={{ display: 'grid', gap: 18, gridTemplateColumns: 'minmax(0, 1.2fr) minmax(220px, 1fr)' }} className="contentViewer">
          <div style={{ background: '#0a0a0a', borderRadius: 16, overflow: 'hidden', display: 'grid', placeItems: 'center', minHeight: 300 }}>
            {video && u.media?.src
              ? <video key={u.id} src={u.media.src} poster={u.media.thumb ?? undefined} controls autoPlay playsInline style={{ width: '100%', maxHeight: '70dvh' }} />
              : u.media?.thumb
                ? <img src={u.media.thumb} alt={u.file_name} style={{ width: '100%', maxHeight: '70dvh', objectFit: 'contain' }} />
                : <span style={{ color: '#fff', padding: 24 }}>No preview yet. Open it in OneDrive.</span>}
          </div>
          <div style={{ display: 'grid', gap: 12, alignContent: 'start' }}>
            <div>
              <h2 id="viewer-title" className={c.modalTitle} style={{ margin: 0, wordBreak: 'break-word' }}>{u.file_name}</h2>
              <p className={w.muted} style={{ margin: '4px 0 0' }}>{sizeLabel(u.size_bytes)} · sent {timeOf(u.created_at)}</p>
            </div>
            {u.note && <p style={{ margin: 0, whiteSpace: 'pre-wrap', borderLeft: '3px solid #e50586', paddingLeft: 10 }}>{u.note}</p>}
            <div className={p.filters} role="group" aria-label="Status">
              {(['new', 'using', 'used', 'skipped'] as const).map((st) => (
                <button key={st} type="button" className={`${p.filterChip} ${u.status === st ? p.filterChipOn : ''}`} onClick={() => onPatch({ status: st })}>{ADMIN_UPLOAD_LABEL[st]}</button>
              ))}
              <button type="button" className={`${p.filterChip} ${u.favorite ? p.filterChipOn : ''}`} onClick={() => onPatch({ favorite: !u.favorite })}>★ {u.favorite ? 'Starred' : 'Star'}</button>
            </div>
            <label>
              <span className={p.label}>Your note</span>
              <textarea className={p.textarea} rows={3} value={note} onChange={(e) => setNote(e.target.value)} onBlur={() => { if ((u.admin_note ?? '') !== note) onPatch({ admin_note: note }); }}
                placeholder="Best part at 0:12, use for the launch reel…" />
            </label>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <button type="button" className={`${p.btn} ${p.btnPrimary}`} onClick={onMakePost}>Make a post from this</button>
              {u.media?.web_url && <a href={u.media.web_url} target="_blank" rel="noreferrer" className={p.btn}>Open in OneDrive</a>}
              <button type="button" className={p.btn} onClick={onClose}>Close</button>
            </div>
            <p className={w.muted} style={{ margin: 0, fontSize: 13 }}>
              To edit: it’s already on your Mac in OneDrive → Thrive Content, so open it in CapCut from there (or from the OneDrive app on your phone into Edits). Export the finished one into the client’s Edited folder.
            </p>
          </div>
        </div>
        <style>{'@media (max-width: 700px) { .contentViewer { grid-template-columns: 1fr !important; } }'}</style>
      </div>
    </>
  );
}

// ------------------------------------------------------------ edited

function Edited({ data, clientId, reload, onSend, openPost }: {
  data: Detail; clientId: string; reload: () => Promise<void>; onSend: (f: EditedFile) => void; openPost: () => void;
}) {
  const { notify } = useCrm();
  const input = useRef<HTMLInputElement>(null);
  const [progress, setProgress] = useState<string | null>(null);

  async function upload(files: FileList | null) {
    if (!files?.length) return;
    for (const f of Array.from(files)) {
      const problem = contentFileProblem(f);
      if (problem) { notify(problem, 'error'); continue; }
      try {
        setProgress(`${f.name}: starting…`);
        const { upload_url } = await apiSend<{ upload_url: string }>(`/api/admin/content/${clientId}`, 'POST', { action: 'upload_url', file: { name: f.name, size: f.size, type: f.type } });
        const headers = await adminHeaders();
        await uploadToOneDrive(f, upload_url, {
          onProgress: (sent) => setProgress(`${f.name}: ${Math.round((sent / f.size) * 100)}%`),
          proxy: async (chunk, range) => {
            const res = await fetch('/api/admin/content/chunk', { method: 'PUT', headers: { ...headers, 'X-Upload-Url': upload_url, 'X-Content-Range': range }, body: chunk });
            const j = (await res.json().catch(() => ({}))) as { data?: { done: boolean; item: { id: string } | null }; error?: string };
            if (!res.ok || !j.data) throw new Error(j.error ?? 'Upload failed');
            return j.data;
          },
        });
      } catch (e) {
        notify(`${f.name}: ${e instanceof Error ? e.message : 'upload failed'}`, 'error');
      }
    }
    setProgress(null);
    if (input.current) input.current.value = '';
    await reload();
  }

  const fresh = data.edited.filter((f) => !f.in_post);
  const used = data.edited.filter((f) => f.in_post);

  return (
    <div style={{ display: 'grid', gap: 16 }}>
      <div className={w.card} style={{ display: 'grid', gap: 10 }}>
        <p style={{ margin: 0 }}>
          Export finished videos and graphics from CapCut or Edits into <strong>OneDrive → {data.folder?.path ?? `Thrive Content/${data.client.name}`}/Edited</strong>. They show up here (refresh), ready to send for approval.
          Editing on your phone? Upload the finished file here instead.
        </p>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
          <input ref={input} type="file" accept={CONTENT_ACCEPT} multiple hidden onChange={(e) => upload(e.target.files)} />
          <button type="button" className={p.btn} disabled={!data.ready || progress !== null} onClick={() => input.current?.click()}>Upload a finished file</button>
          <button type="button" className={p.btn} onClick={() => void reload()}>Refresh</button>
          {progress && <span className={w.muted}>{progress}</span>}
        </div>
      </div>
      {!data.edited.length && <div className={w.empty}>The Edited folder is empty.</div>}
      {fresh.length > 0 && (
        <div style={{ display: 'grid', gap: 12, gridTemplateColumns: 'repeat(auto-fill, minmax(150px, 1fr))' }}>
          {fresh.map((f) => (
            <div key={f.item_id} style={{ display: 'grid', gap: 6, minWidth: 0 }}>
              <a href={f.media.web_url ?? '#'} target="_blank" rel="noreferrer" style={{ display: 'block' }} aria-label={`Open ${f.name} in OneDrive`}>
                <Thumb media={f.media} name={f.name} mime={f.mime} />
              </a>
              <span style={{ fontSize: 12, fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{f.name}</span>
              <button type="button" className={`${p.btn} ${p.btnSmall} ${p.btnPrimary}`} onClick={() => onSend(f)}>Send for approval</button>
            </div>
          ))}
        </div>
      )}
      {used.length > 0 && (
        <details>
          <summary className={w.muted} style={{ cursor: 'pointer' }}>Already in a post ({used.length})</summary>
          <div style={{ display: 'grid', gap: 12, gridTemplateColumns: 'repeat(auto-fill, minmax(110px, 1fr))', marginTop: 10 }}>
            {used.map((f) => (
              <button key={f.item_id} type="button" onClick={openPost} style={{ all: 'unset', cursor: 'pointer', display: 'grid', gap: 4 }}>
                <Thumb media={f.media} name={f.name} mime={f.mime} size="sm" />
                <span className={w.muted} style={{ fontSize: 11, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{f.name}</span>
              </button>
            ))}
          </div>
        </details>
      )}
    </div>
  );
}

// ------------------------------------------------------------ posts

const POST_ORDER: PostStatus[] = ['changes', 'approved', 'draft', 'sent', 'posted'];
const POST_GROUP: Record<PostStatus, string> = {
  changes: 'They asked for changes',
  approved: 'Approved: ready to post',
  draft: 'Drafts',
  sent: 'Waiting on them',
  posted: 'Posted',
};

type PreviewFile = { name: string; mime: string | null; media?: ContentMedia | null };

function Posts({ data, reload, onEdit, onPreview }: { data: Detail; reload: () => Promise<void>; onEdit: (p: ContentPost) => void; onPreview: (f: PreviewFile) => void }) {
  const focus = typeof window !== 'undefined' ? new URLSearchParams(window.location.search).get('post') : null;
  useEffect(() => {
    if (focus) setTimeout(() => document.getElementById(`post-${focus}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' }), 80);
  }, [focus]);
  if (!data.posts.length) {
    return <div className={w.empty}>No posts yet. Send one for approval from the Edited tab, or with New post.</div>;
  }
  return (
    <div style={{ display: 'grid', gap: 18 }}>
      {POST_ORDER.map((st) => {
        const list = data.posts.filter((x) => x.status === st);
        if (!list.length) return null;
        return (
          <div key={st} style={{ display: 'grid', gap: 10 }}>
            <h2 className={w.cardTitle} style={{ margin: 0 }}>{POST_GROUP[st]} <span className={w.muted}>({list.length})</span></h2>
            {list.map((post) => <PostRow key={post.id} post={post} focused={post.id === focus} reload={reload} onEdit={() => onEdit(post)} onPreview={onPreview} />)}
          </div>
        );
      })}
    </div>
  );
}

function PostRow({ post, focused, reload, onEdit, onPreview }: { post: ContentPost; focused: boolean; reload: () => Promise<void>; onEdit: () => void; onPreview: (f: PreviewFile) => void }) {
  const { notify } = useCrm();
  const [busy, setBusy] = useState(false);
  const [posting, setPosting] = useState(false);
  const [url, setUrl] = useState('');

  async function act(body: unknown, done: string) {
    setBusy(true);
    try {
      const r = await apiSend<{ message: string | null }>(`/api/admin/content/posts/${post.id}`, 'PATCH', body);
      notify(r.message ?? done);
      setPosting(false);
      await reload();
    } catch (e) { notify(e instanceof Error ? e.message : 'Could not save', 'error'); }
    setBusy(false);
  }
  async function remove() {
    if (!window.confirm(`Delete “${post.title}”? The files stay in OneDrive.`)) return;
    setBusy(true);
    try { await apiSend(`/api/admin/content/posts/${post.id}`, 'DELETE'); notify('Deleted'); await reload(); }
    catch (e) { notify(e instanceof Error ? e.message : 'Could not delete', 'error'); }
    setBusy(false);
  }

  return (
    <div id={`post-${post.id}`} className={`${w.card} ${s.postRow}`} style={{ outline: focused ? '3px solid #e50586' : undefined }}>
      <div style={{ display: 'grid', gap: 6 }}>
        {post.files.slice(0, 1).map((f) => (
          <button key={f.item_id} type="button" onClick={() => onPreview(f)} aria-label={`Watch ${f.name}`} style={{ all: 'unset', cursor: 'pointer', display: 'block' }}>
            <Thumb media={f.media} name={f.name} mime={f.mime} />
          </button>
        ))}
        {post.files.length > 1 && <span className={w.muted} style={{ fontSize: 12 }}>+{post.files.length - 1} more</span>}
      </div>
      <div style={{ display: 'grid', gap: 8, minWidth: 0 }}>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
          <strong style={{ fontSize: 17 }}>{post.title}</strong>
          <span className={w.pill} style={POST_PILL[post.status]}>{POST_LABEL[post.status]}</span>
        </div>
        <span className={w.muted}>
          {[post.platforms.join(', ') || null, post.post_on ? `Going up ${longDay(post.post_on)}` : null, post.sent_at && post.status === 'sent' ? `sent ${shortDay(post.sent_at)}` : null, post.posted_at ? `posted ${shortDay(post.posted_at)}` : null].filter(Boolean).join(' · ')}
        </span>
        {post.caption && <p style={{ margin: 0, whiteSpace: 'pre-wrap', fontSize: 14 }}>{post.caption}</p>}
        {post.client_note && (post.status === 'changes' || post.status === 'approved') && (
          <p style={{ margin: 0, whiteSpace: 'pre-wrap', borderLeft: `3px solid ${post.status === 'changes' ? '#fd6100' : '#0cf574'}`, paddingLeft: 10 }}>
            <strong>They said:</strong> {post.client_note}
          </p>
        )}
        {post.post_url && <a href={post.post_url} target="_blank" rel="noreferrer" style={{ fontSize: 14 }}>See the live post</a>}
        {posting ? (
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <input className={p.input} style={{ flex: '1 1 240px' }} value={url} onChange={(e) => setUrl(e.target.value)} placeholder="Link to the post (optional)" />
            <button type="button" className={`${p.btn} ${p.btnPrimary}`} disabled={busy} onClick={() => act({ action: 'posted', post_url: url.trim() || null }, 'Marked posted')}>Mark posted</button>
            <button type="button" className={p.btn} onClick={() => setPosting(false)}>Back</button>
          </div>
        ) : (
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            {post.status === 'draft' && <button type="button" className={`${p.btn} ${p.btnSmall} ${p.btnPrimary}`} disabled={busy} onClick={() => act({ action: 'send' }, 'Sent')}>Send for approval</button>}
            {post.status === 'changes' && <button type="button" className={`${p.btn} ${p.btnSmall} ${p.btnPrimary}`} disabled={busy} onClick={onEdit}>Update and send again</button>}
            {post.status === 'approved' && <button type="button" className={`${p.btn} ${p.btnSmall} ${p.btnPrimary}`} disabled={busy} onClick={() => setPosting(true)}>Mark posted</button>}
            {post.status === 'sent' && <button type="button" className={`${p.btn} ${p.btnSmall}`} disabled={busy} onClick={() => act({ action: 'send' }, 'Sent again')}>Remind them</button>}
            {post.status !== 'posted' && post.status !== 'changes' && <button type="button" className={`${p.btn} ${p.btnSmall}`} disabled={busy} onClick={onEdit}>Edit</button>}
            {post.status === 'sent' && <button type="button" className={`${p.btn} ${p.btnSmall}`} disabled={busy} onClick={() => setPosting(true)}>Mark posted</button>}
            <button type="button" className={`${p.btn} ${p.btnSmall} ${p.btnDanger}`} disabled={busy} onClick={remove}>Delete</button>
          </div>
        )}
        {post.history.length > 1 && (
          <details>
            <summary className={w.muted} style={{ cursor: 'pointer', fontSize: 13 }}>History</summary>
            <ul style={{ margin: '6px 0 0', paddingLeft: 18, fontSize: 13 }}>
              {post.history.map((h, i) => (
                <li key={i}>{timeOf(h.at)}: {h.by === 'client' ? 'They' : 'You'} {h.action}{h.note ? ` — “${h.note}”` : ''}</li>
              ))}
            </ul>
          </details>
        )}
      </div>
    </div>
  );
}

// ------------------------------------------------------------ composer

function Composer({ data, clientId, initial, onClose, onDone }: {
  data: Detail; clientId: string; initial: { post?: ContentPost; items?: string[]; sources?: string[] };
  onClose: () => void; onDone: (message: string) => void;
}) {
  const post = initial.post;
  const [title, setTitle] = useState(post?.title ?? '');
  const [caption, setCaption] = useState(post?.caption ?? '');
  const [platforms, setPlatforms] = useState<string[]>(post?.platforms ?? ['Instagram']);
  const [postOn, setPostOn] = useState(post?.post_on ?? '');
  const [project, setProject] = useState(post?.project_id ?? data.projects.find((x) => x.social)?.id ?? '');
  const [items, setItems] = useState<string[]>(post?.files.map((f) => f.item_id) ?? initial.items ?? []);
  const [sources, setSources] = useState<string[]>(post?.source_ids ?? initial.sources ?? []);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && !busy) onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose, busy]);

  // Files to choose from: the Edited folder, plus any already on this post.
  const choices: { item_id: string; name: string; mime: string | null; media?: ContentMedia | null }[] = [
    ...(post?.files.filter((f) => !data.edited.some((e) => e.item_id === f.item_id)) ?? []),
    ...data.edited.filter((e) => !e.in_post || e.in_post === post?.id),
  ];
  const toggle = (list: string[], id: string) => (list.includes(id) ? list.filter((x) => x !== id) : [...list, id]);

  async function save(send: boolean) {
    setError('');
    if (!title.trim()) return setError('Give it a name.');
    if (!items.length) return setError('Pick the finished file. Export it into the Edited folder first.');
    setBusy(true);
    const body = { title: title.trim(), caption: caption || null, platforms, post_on: postOn || null, project_id: project || null, item_ids: items, source_ids: sources };
    try {
      if (post) {
        const r = await apiSend<{ message: string | null }>(`/api/admin/content/posts/${post.id}`, 'PATCH', { action: 'edit', post: body, send });
        onDone(r.message ?? 'Saved');
      } else {
        const r = await apiSend<{ id: string; sent: string | null }>(`/api/admin/content/${clientId}`, 'POST', { action: 'create_post', post: body, send });
        onDone(r.sent ?? 'Saved as a draft');
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save');
      setBusy(false);
    }
  }

  const sourceChoices = data.uploads.filter((u) => u.status !== 'skipped' || sources.includes(u.id)).slice(0, 60);

  return (
    <>
      <div className={c.backdrop} onClick={() => { if (!busy) onClose(); }} style={{ zIndex: 60 }} />
      <div className={c.modal} role="dialog" aria-modal="true" aria-labelledby="composer-title" style={{ zIndex: 61, width: 'min(720px, calc(100vw - 32px))' }}>
        <h2 id="composer-title" className={c.modalTitle}>{post ? (post.status === 'changes' ? 'Update and send again' : 'Edit post') : `New post for ${data.client.name}`}</h2>
        <div style={{ display: 'grid', gap: 14 }}>
          <label>
            <span className={p.label}>Name</span>
            <input className={p.input} value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Grand opening reel" autoFocus />
          </label>

          <div>
            <span className={p.label}>Finished file{items.length > 1 ? 's (carousel)' : ''}</span>
            {choices.length === 0 ? (
              <p className={w.muted} style={{ margin: '4px 0 0' }}>Nothing in the Edited folder yet. Export from CapCut into OneDrive → {data.folder?.path ?? 'Thrive Content/…'}/Edited, or upload it on the Edited tab.</p>
            ) : (
              <div style={{ display: 'grid', gap: 8, gridTemplateColumns: 'repeat(auto-fill, minmax(92px, 1fr))', marginTop: 6 }}>
                {choices.map((f) => {
                  const on = items.includes(f.item_id);
                  return (
                    <button key={f.item_id} type="button" onClick={() => setItems(toggle(items, f.item_id))} aria-pressed={on} title={f.name}
                      style={{ all: 'unset', cursor: 'pointer', display: 'grid', gap: 4, borderRadius: 16, outline: on ? '3px solid #e50586' : '1px solid #e6e6e6', padding: 4 }}>
                      <Thumb media={f.media} name={f.name} mime={f.mime} size="sm" />
                      <span style={{ fontSize: 11, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{on ? `✓ ${items.indexOf(f.item_id) + 1} · ` : ''}{f.name}</span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          <label>
            <span className={p.label}>Caption</span>
            <textarea className={p.textarea} rows={5} value={caption} onChange={(e) => setCaption(e.target.value)} placeholder="The caption and hashtags they’ll approve" />
          </label>

          <div>
            <span className={p.label}>Where it’s going</span>
            <div className={p.filters} style={{ marginTop: 6 }}>
              {PLATFORMS.map((pl) => (
                <button key={pl} type="button" className={`${p.filterChip} ${platforms.includes(pl) ? p.filterChipOn : ''}`} onClick={() => setPlatforms(toggle(platforms, pl))}>{pl}</button>
              ))}
            </div>
          </div>

          <div style={{ display: 'grid', gap: 12, gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))' }}>
            <label>
              <span className={p.label}>Going up on (optional)</span>
              <input type="date" className={p.input} value={postOn} onChange={(e) => setPostOn(e.target.value)} />
            </label>
            {data.projects.length > 0 && (
              <label>
                <span className={p.label}>Project</span>
                <select className={p.select} value={project} onChange={(e) => setProject(e.target.value)}>
                  <option value="">None</option>
                  {data.projects.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
                </select>
              </label>
            )}
          </div>

          {sourceChoices.length > 0 && (
            <details open={sources.length > 0}>
              <summary style={{ cursor: 'pointer' }}><span className={p.label} style={{ display: 'inline' }}>Made from their clips ({sources.length})</span></summary>
              <p className={w.muted} style={{ margin: '4px 0 8px', fontSize: 13 }}>Ticked clips are marked Used.</p>
              <div style={{ display: 'grid', gap: 8, gridTemplateColumns: 'repeat(auto-fill, minmax(76px, 1fr))' }}>
                {sourceChoices.map((u) => {
                  const on = sources.includes(u.id);
                  return (
                    <button key={u.id} type="button" onClick={() => setSources(toggle(sources, u.id))} aria-pressed={on} title={u.file_name}
                      style={{ all: 'unset', cursor: 'pointer', borderRadius: 16, outline: on ? '3px solid #3943b7' : '1px solid #e6e6e6', padding: 3 }}>
                      <Thumb media={u.media} name={u.file_name} mime={u.mime} size="sm" />
                    </button>
                  );
                })}
              </div>
            </details>
          )}

          {error && <p style={{ margin: 0, color: '#e50586' }}>{error}</p>}
        </div>
        <div className={c.modalActions} style={{ flexWrap: 'wrap' }}>
          <button type="button" className={p.btn} disabled={busy} onClick={onClose}>Cancel</button>
          {(!post || post.status === 'draft') && <button type="button" className={p.btn} disabled={busy} onClick={() => save(false)}>Save as draft</button>}
          {post && post.status !== 'draft' && post.status !== 'changes' && <button type="button" className={p.btn} disabled={busy} onClick={() => save(false)}>Save</button>}
          <button type="button" className={`${p.btn} ${p.btnPrimary}`} disabled={busy} onClick={() => save(true)}>
            {busy ? 'Saving…' : post?.status === 'approved' ? 'Save and send again' : 'Send for approval'}
          </button>
        </div>
        <p className={w.muted} style={{ margin: '10px 0 0', fontSize: 13 }}>They get an email (and a text if they said yes to texts) with a link to watch it in their portal and approve it or ask for changes.</p>
      </div>
    </>
  );
}

// ------------------------------------------------------------ preview

function Preview({ file, onClose }: { file: PreviewFile; onClose: () => void }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  const video = kindOf(file.mime, file.name) === 'video';
  return (
    <>
      <div className={c.backdrop} onClick={onClose} style={{ zIndex: 60 }} />
      <div className={c.modal} role="dialog" aria-modal="true" aria-label={file.name} style={{ zIndex: 61, width: 'min(460px, calc(100vw - 24px))', padding: 12, display: 'grid', gap: 10 }}>
        <div style={{ background: '#0a0a0a', borderRadius: 16, overflow: 'hidden', display: 'grid', placeItems: 'center', minHeight: 240 }}>
          {video && file.media?.src
            ? <video src={file.media.src} poster={file.media.thumb ?? undefined} controls autoPlay playsInline style={{ width: '100%', maxHeight: '75dvh' }} />
            : file.media?.thumb
              ? <img src={file.media.thumb} alt={file.name} style={{ width: '100%', maxHeight: '75dvh', objectFit: 'contain' }} />
              : <span style={{ color: '#fff', padding: 24 }}>No preview. Open it in OneDrive.</span>}
        </div>
        <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', flexWrap: 'wrap' }}>
          {file.media?.web_url && <a href={file.media.web_url} target="_blank" rel="noreferrer" className={p.btn}>Open in OneDrive</a>}
          <button type="button" className={`${p.btn} ${p.btnPrimary}`} onClick={onClose}>Close</button>
        </div>
      </div>
    </>
  );
}
