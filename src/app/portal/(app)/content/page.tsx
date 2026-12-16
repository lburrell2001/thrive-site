'use client';

// Send Content (migration 094): social media clients send videos and photos
// straight from their phone's camera roll into Lauren's OneDrive (no size
// trouble: the browser sends each file in pieces), and approve the finished
// posts she makes from them. Server: /api/portal/content.

import { Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { supabasePortal } from '@/lib/supabasePortal';
import { portalApi } from '@/lib/portalApi';
import { portalTrack } from '@/lib/portalTrack';
import { uploadToOneDrive } from '@/lib/oneDriveUpload';
import {
  CLIENT_POST_LABEL, CLIENT_UPLOAD_LABEL, CONTENT_ACCEPT, MAX_FILES, contentFileProblem, kindOf, sizeLabel,
  type ContentPost, type ContentUpload, type PostStatus,
} from '@/lib/clientContent';
import s from '@/components/questionnaire/questionnaire.module.css';

type Data = {
  ready: boolean;
  social: boolean;
  projects: { id: string; name: string; social: boolean }[];
  uploads: ContentUpload[];
  posts: ContentPost[];
};

const day = (d: string) => new Date(d.length === 10 ? `${d}T12:00:00` : d).toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' });
const shortDay = (d: string) => new Date(d).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });

const POST_PILL: Record<PostStatus, { bg: string; fg: string }> = {
  draft: { bg: '#0a0a0a', fg: '#fff' },
  sent: { bg: '#e50586', fg: '#fff' },
  changes: { bg: '#fd6100', fg: '#0a0a0a' },
  approved: { bg: '#0cf574', fg: '#0a0a0a' },
  posted: { bg: '#3943b7', fg: '#fff' },
};

export default function Page() {
  return <Suspense fallback={null}><ContentPage /></Suspense>;
}

function ContentPage() {
  const focus = useSearchParams().get('post');
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    try { setData(await portalApi<Data>('/api/portal/content')); setError(''); }
    catch (e) { setError(e instanceof Error ? e.message : 'Could not load this page'); }
  }, []);
  useEffect(() => {
    portalApi<Data>('/api/portal/content')
      .then((d) => setData(d))
      .catch((e) => setError(e instanceof Error ? e.message : 'Could not load this page'));
  }, []);

  const scrolled = useRef(false);
  useEffect(() => {
    if (!focus || !data || scrolled.current) return;
    scrolled.current = true;
    setTimeout(() => document.getElementById(`post-${focus}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 50);
  }, [focus, data]);

  const toApprove = data?.posts.filter((p) => p.status === 'sent') ?? [];
  const others = data?.posts.filter((p) => p.status !== 'sent') ?? [];

  return (
    <div className={s.wrap} style={{ background: '#ffffff' }}>
      {error && <p className={s.err}>{error}</p>}
      {!data && !error && <p className={s.muted}>Loading…</p>}

      {data && toApprove.length > 0 && (
        <div style={{ display: 'grid', gap: 14 }}>
          <h2 className={s.h2} style={{ margin: 0 }}>Ready For You To Approve</h2>
          {toApprove.map((p) => <PostCard key={p.id} post={p} reload={load} />)}
        </div>
      )}

      {data && <Sender data={data} reload={load} />}

      {data && others.length > 0 && (
        <div style={{ display: 'grid', gap: 14 }}>
          <h2 className={s.h2} style={{ margin: 0 }}>Your Posts</h2>
          {others.map((p) => <PostCard key={p.id} post={p} reload={load} />)}
        </div>
      )}

      {data && data.uploads.length > 0 && <Sent uploads={data.uploads} />}
    </div>
  );
}

type Pick = { key: string; file: File; sent: number; state: 'waiting' | 'sending' | 'done' | 'failed'; error?: string };

function Sender({ data, reload }: { data: Data; reload: () => Promise<void> }) {
  const defaultProject = data.projects.find((p) => p.social)?.id ?? (data.projects.length === 1 ? data.projects[0].id : '');
  const [picks, setPicks] = useState<Pick[]>([]);
  const [note, setNote] = useState('');
  const [project, setProject] = useState(defaultProject);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [done, setDone] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);

  // Leaving mid-upload loses the rest: ask first.
  useEffect(() => {
    if (!busy) return;
    const warn = (e: BeforeUnloadEvent) => { e.preventDefault(); };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [busy]);

  function add(files: FileList | null) {
    if (!files) return;
    setErr(''); setDone(null);
    const next = [...picks];
    const problems: string[] = [];
    for (const f of Array.from(files)) {
      const p = contentFileProblem(f);
      if (p) { problems.push(p); continue; }
      if (next.length >= MAX_FILES) { problems.push(`You can send up to ${MAX_FILES} at a time.`); break; }
      next.push({ key: `${f.name}-${f.size}-${f.lastModified}-${Math.random()}`, file: f, sent: 0, state: 'waiting' });
    }
    setPicks(next);
    if (problems.length) setErr([...new Set(problems)].join(' '));
    if (input.current) input.current.value = '';
  }

  const patch = (key: string, p: Partial<Pick>) => setPicks((cur) => cur.map((x) => (x.key === key ? { ...x, ...p } : x)));

  async function send() {
    const todo = picks.filter((p) => p.state !== 'done');
    if (!todo.length) return;
    setBusy(true); setErr('');
    try {
      const started = await portalApi<{ batch_id: string; uploads: { id: string; upload_url: string }[] }>('/api/portal/content', {
        body: { action: 'start', note: note.trim() || null, project_id: project || null, files: todo.map((p) => ({ name: p.file.name, size: p.file.size, type: p.file.type })) },
      });
      const { data: { session } } = await supabasePortal.auth.getSession();
      let ok = 0;
      for (let i = 0; i < todo.length; i++) {
        const pick = todo[i];
        const up = started.uploads[i];
        patch(pick.key, { state: 'sending', sent: 0 });
        try {
          const item = await uploadToOneDrive(pick.file, up.upload_url, {
            onProgress: (sent) => patch(pick.key, { sent }),
            proxy: async (chunk, range) => {
              const res = await fetch(`/api/portal/content/${up.id}/chunk`, {
                method: 'PUT',
                headers: { Authorization: `Bearer ${session?.access_token ?? ''}`, 'X-Content-Range': range },
                body: chunk,
              });
              const j = (await res.json().catch(() => ({}))) as { done?: boolean; item?: { id: string } | null; error?: string };
              if (!res.ok) throw new Error(j.error ?? 'Upload failed');
              return { done: Boolean(j.done), item: j.item ?? null };
            },
          });
          await portalApi('/api/portal/content', { body: { action: 'complete', id: up.id, item_id: item.id } });
          patch(pick.key, { state: 'done', sent: pick.file.size });
          ok++;
        } catch (e) {
          patch(pick.key, { state: 'failed', error: e instanceof Error ? e.message : 'Didn’t finish' });
          void portalApi('/api/portal/content', { body: { action: 'fail', id: up.id } }).catch(() => undefined);
        }
      }
      if (ok) {
        await portalApi('/api/portal/content', { body: { action: 'done', batch_id: started.batch_id } }).catch(() => undefined);
        void portalTrack('action', { label: `Sent content (${ok})` });
        setDone(ok === todo.length ? 'Got it, thank you! I’ll let you know when there’s a post for you to approve.' : `${ok} of ${todo.length} sent. Try the others again.`);
        setPicks((cur) => cur.filter((p) => p.state !== 'done'));
        if (ok === todo.length) setNote('');
        await reload();
      } else {
        setErr('Nothing finished uploading. Check your connection and try again.');
      }
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Could not start the upload');
    }
    setBusy(false);
  }

  const total = picks.reduce((n, p) => n + p.file.size, 0);
  const sent = picks.reduce((n, p) => n + (p.state === 'done' ? p.file.size : p.sent), 0);

  if (!data.ready) {
    return (
      <section className={s.card}>
        <h2 className={s.h2}>Send Me Your Videos And Photos</h2>
        <p className={s.muted} style={{ fontSize: 15 }}>Uploading here isn’t switched on just yet. For now, text or email them to me and I’ll take it from there.</p>
      </section>
    );
  }

  return (
    <section className={s.card} style={{ display: 'grid', gap: 14 }}>
      <div>
        <h2 className={s.h2}>Send Me Your Videos And Photos</h2>
        <p className={s.muted} style={{ fontSize: 15, marginTop: 4 }}>
          Record on your phone, then send it here, full quality and any length. It goes straight to me, and I’ll turn it into posts for you to approve.
        </p>
      </div>

      <input ref={input} type="file" accept={CONTENT_ACCEPT} multiple hidden onChange={(e) => add(e.target.files)} />
      <button type="button" className={`${s.btn} ${picks.length ? '' : s.btnPrimary}`} style={{ justifySelf: 'start' }} disabled={busy} onClick={() => input.current?.click()}>
        {picks.length ? '+ Add More' : 'Choose Videos & Photos'}
      </button>

      {picks.length > 0 && (
        <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'grid', gap: 8 }}>
          {picks.map((p) => {
            const pct = p.file.size ? Math.round(((p.state === 'done' ? p.file.size : p.sent) / p.file.size) * 100) : 0;
            return (
              <li key={p.key} style={{ display: 'grid', gap: 6, padding: '10px 12px', border: '1px solid #e6e6e6', borderRadius: 14 }}>
                <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
                  <span aria-hidden style={{ fontSize: 18 }}>{kindOf(p.file.type, p.file.name) === 'video' ? '🎬' : '📷'}</span>
                  <span style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', fontWeight: 600 }}>{p.file.name}</span>
                  <span className={s.muted} style={{ fontSize: 13, whiteSpace: 'nowrap' }}>
                    {p.state === 'sending' ? `${pct}%` : p.state === 'done' ? 'Sent' : p.state === 'failed' ? 'Didn’t finish' : sizeLabel(p.file.size)}
                  </span>
                  {!busy && p.state !== 'done' && (
                    <button type="button" className={s.fileX} aria-label={`Remove ${p.file.name}`} onClick={() => setPicks((cur) => cur.filter((x) => x.key !== p.key))}>×</button>
                  )}
                </div>
                {(p.state === 'sending' || p.state === 'done') && <div className={s.bar}><div className={s.barFill} style={{ width: `${pct}%` }} /></div>}
                {p.state === 'failed' && p.error && <span className={s.err} style={{ margin: 0, fontSize: 13 }}>{p.error}</span>}
              </li>
            );
          })}
        </ul>
      )}

      {picks.length > 0 && (
        <>
          {data.projects.length > 1 && (
            <label style={{ display: 'grid', gap: 6 }}>
              <span style={{ fontWeight: 600, fontSize: 14 }}>For Which Project?</span>
              <select className={s.input} value={project} disabled={busy} onChange={(e) => setProject(e.target.value)}>
                <option value="">Not sure</option>
                {data.projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
              </select>
            </label>
          )}
          <label style={{ display: 'grid', gap: 6 }}>
            <span style={{ fontWeight: 600, fontSize: 14 }}>Anything I Should Know? (Optional)</span>
            <textarea className={s.textarea} rows={3} value={note} disabled={busy} onChange={(e) => setNote(e.target.value)}
              placeholder="What’s happening in these, caption ideas, a day you’d like it posted…" />
          </label>
          {busy && (
            <div style={{ display: 'grid', gap: 6 }}>
              <div className={s.bar}><div className={s.barFill} style={{ width: `${total ? Math.round((sent / total) * 100) : 0}%` }} /></div>
              <span className={s.muted} style={{ fontSize: 13 }}>Sending {sizeLabel(sent)} of {sizeLabel(total)}. Keep this page open until it’s done.</span>
            </div>
          )}
          <button type="button" className={`${s.btn} ${s.btnPrimary}`} style={{ justifySelf: 'start' }} disabled={busy || !picks.some((p) => p.state !== 'done')} onClick={send}>
            {busy ? 'Sending…' : picks.some((p) => p.state === 'failed') ? 'Try Again' : `Send ${picks.length === 1 ? 'It' : `All ${picks.length}`}`}
          </button>
        </>
      )}

      {done && <p style={{ margin: 0, fontSize: 15, fontWeight: 700 }}>{done}</p>}
      {err && <p className={s.err} style={{ margin: 0 }}>{err}</p>}
    </section>
  );
}

function Media({ file, small }: { file: ContentPost['files'][number]; small?: boolean }) {
  const m = file.media;
  const isVideo = kindOf(file.mime, file.name) === 'video';
  if (!m?.src && !m?.thumb) return <div style={{ padding: 16, background: '#f5f5f5', borderRadius: 14, fontSize: 14 }}>{file.name}</div>;
  if (small) return <img src={m?.thumb ?? ''} alt={file.name} style={{ width: '100%', aspectRatio: '1', objectFit: 'cover', borderRadius: 12, background: '#f5f5f5' }} />;
  return isVideo && m?.src
    ? <video src={m.src} poster={m.thumb ?? undefined} controls playsInline preload="metadata" style={{ width: '100%', maxHeight: '60dvh', background: '#0a0a0a', borderRadius: 14 }} />
    : <img src={m?.thumb ?? m?.src ?? ''} alt={file.name} style={{ width: '100%', maxHeight: '60dvh', objectFit: 'contain', background: '#f5f5f5', borderRadius: 14 }} />;
}

function PostCard({ post: p, reload }: { post: ContentPost; reload: () => Promise<void> }) {
  const [asking, setAsking] = useState(false);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const pill = POST_PILL[p.status];

  async function respond(answer: 'approve' | 'changes') {
    setBusy(true); setErr('');
    try {
      await portalApi('/api/portal/content', { body: { action: 'respond', post_id: p.id, answer, note: note.trim() || null } });
      void portalTrack('action', { label: answer === 'approve' ? 'Approved a post' : 'Asked for post changes' });
      await reload();
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Could not send');
    }
    setBusy(false);
  }

  return (
    <section id={`post-${p.id}`} className={s.card} style={{ display: 'grid', gap: 12, scrollMarginTop: 16 }}>
      <div className={s.top}>
        <div style={{ minWidth: 0 }}>
          <h3 className={s.h2} style={{ fontSize: 20 }}>{p.title}</h3>
          <p className={s.muted}>
            {[p.platforms.join(', ') || null, p.post_on ? `Going up ${day(p.post_on)}` : null, p.posted_at ? `Posted ${shortDay(p.posted_at)}` : null].filter(Boolean).join(' · ')}
          </p>
        </div>
        <span className={s.pill} style={{ background: pill.bg, color: pill.fg }}>{CLIENT_POST_LABEL[p.status]}</span>
      </div>

      {p.status === 'sent' && p.files.length > 0 && (
        <div style={{ display: 'grid', gap: 10, gridTemplateColumns: p.files.length > 1 ? 'repeat(auto-fill, minmax(220px, 1fr))' : '1fr', maxWidth: p.files.length > 1 ? undefined : 420 }}>
          {p.files.map((f) => <Media key={f.item_id} file={f} />)}
        </div>
      )}
      {p.status !== 'sent' && p.status !== 'posted' && p.files.length > 0 && (
        <div style={{ display: 'grid', gap: 8, gridTemplateColumns: 'repeat(auto-fill, minmax(84px, 110px))' }}>
          {p.files.map((f) => <Media key={f.item_id} file={f} small />)}
        </div>
      )}
      {p.caption && (
        <div>
          <span style={{ fontWeight: 600, fontSize: 14 }}>Caption</span>
          <p style={{ margin: '4px 0 0', fontSize: 15, lineHeight: 1.55, whiteSpace: 'pre-wrap' }}>{p.caption}</p>
        </div>
      )}
      {p.status === 'changes' && p.client_note && (
        <p style={{ margin: 0, fontSize: 14, borderLeft: '3px solid #fd6100', paddingLeft: 12, whiteSpace: 'pre-wrap' }}>You asked: {p.client_note}</p>
      )}
      {p.status === 'posted' && p.post_url && (
        <a href={p.post_url} target="_blank" rel="noreferrer" className={s.btn} style={{ justifySelf: 'start' }}>See The Post</a>
      )}

      {p.status === 'sent' && (
        asking ? (
          <div style={{ display: 'grid', gap: 8 }}>
            <textarea className={s.textarea} rows={3} value={note} onChange={(e) => setNote(e.target.value)} placeholder="What would you like changed? The caption, a part of the video, the music…" autoFocus />
            <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
              <button type="button" className={`${s.btn} ${s.btnPrimary}`} disabled={busy || !note.trim()} onClick={() => respond('changes')}>{busy ? 'Sending…' : 'Send To Lauren'}</button>
              <button type="button" className={s.btn} disabled={busy} onClick={() => setAsking(false)}>Back</button>
            </div>
          </div>
        ) : (
          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
            <button type="button" className={`${s.btn} ${s.btnPrimary}`} disabled={busy} onClick={() => respond('approve')}>{busy ? 'Saving…' : 'Approve'}</button>
            <button type="button" className={s.btn} disabled={busy} onClick={() => setAsking(true)}>Ask For Changes</button>
          </div>
        )
      )}
      {err && <p className={s.err} style={{ margin: 0 }}>{err}</p>}
    </section>
  );
}

function Sent({ uploads }: { uploads: ContentUpload[] }) {
  const [all, setAll] = useState(false);
  const shown = all ? uploads : uploads.slice(0, 12);
  return (
    <section className={s.card} style={{ display: 'grid', gap: 12 }}>
      <h2 className={s.h2}>What You’ve Sent</h2>
      <div style={{ display: 'grid', gap: 10, gridTemplateColumns: 'repeat(auto-fill, minmax(90px, 1fr))' }}>
        {shown.map((u) => (
          <div key={u.id} style={{ display: 'grid', gap: 4, minWidth: 0 }}>
            <div style={{ aspectRatio: '3 / 4', borderRadius: 12, background: '#f5f5f5', overflow: 'hidden', display: 'grid', placeItems: 'center' }}>
              {u.media?.thumb
                ? <img src={u.media.thumb} alt={u.file_name} style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                : <span aria-hidden style={{ fontSize: 28 }}>{u.kind === 'video' ? '🎬' : '📷'}</span>}
            </div>
            <span style={{ fontSize: 12, fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{u.file_name}</span>
            <span className={s.muted} style={{ fontSize: 12 }}>{shortDay(u.created_at)} · {CLIENT_UPLOAD_LABEL[u.status]}</span>
          </div>
        ))}
      </div>
      {uploads.length > 12 && (
        <button type="button" className={s.btn} style={{ justifySelf: 'start' }} onClick={() => setAll(!all)}>{all ? 'Show Fewer' : `Show All ${uploads.length}`}</button>
      )}
    </section>
  );
}
