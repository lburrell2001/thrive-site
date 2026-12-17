'use client';

// The client content tool (migration 094), shared by the portal page
// (/portal/content) and the installable app (/portal/app, texted as /send).
// Three tabs: Send (pick from the camera roll, see them, add a note, send —
// each file goes straight into Lauren's OneDrive in pieces), Approve (posts
// she made, to approve or ask changes on) and Sent (what they've sent).
// Server: /api/portal/content.

import { useCallback, useEffect, useRef, useState } from 'react';
import { supabasePortal } from '@/lib/supabasePortal';
import { portalApi } from '@/lib/portalApi';
import { readCache, writeCache } from '@/lib/pageCache';
import { portalTrack } from '@/lib/portalTrack';
import { eachLimit, uploadToOneDrive } from '@/lib/oneDriveUpload';
import {
  CLIENT_POST_LABEL, CLIENT_UPLOAD_LABEL, CONTENT_ACCEPT, MAX_FILES, PARALLEL_UPLOADS, contentFileProblem, kindOf, sizeLabel,
  type ContentPost, type ContentUpload, type PostStatus,
} from '@/lib/clientContent';
import s from './content.module.css';

export type ContentData = {
  ready: boolean;
  social: boolean;
  projects: { id: string; name: string; social: boolean }[];
  uploads: ContentUpload[];
  posts: ContentPost[];
};

type Tab = 'send' | 'approve' | 'sent';

const longDay = (d: string) => new Date(d.length === 10 ? `${d}T12:00:00` : d).toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' });
const dayKey = (d: string) => new Date(d).toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' });

const POST_PILL: Record<PostStatus, React.CSSProperties> = {
  draft: { background: '#0a0a0a', color: '#fff' },
  sent: { background: '#e50586', color: '#fff' },
  changes: { background: '#fd6100', color: '#0a0a0a' },
  approved: { background: '#0cf574', color: '#0a0a0a' },
  posted: { background: '#3943b7', color: '#fff' },
};

const Icon = {
  send: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M12 16V4M7 9l5-5 5 5M5 20h14" /></svg>,
  approve: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M7 3h10a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2zM9 12l2 2 4-4" /></svg>,
  sent: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z" /></svg>,
  camera: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M12 5v14M5 12h14" /></svg>,
};

export default function ContentTool({ mode, focusPost }: { mode: 'portal' | 'app'; focusPost?: string | null }) {
  const [data, setData] = useState<ContentData | null>(null);
  const [error, setError] = useState('');
  const [tab, setTab] = useState<Tab | null>(null);

  const cacheKey = useRef<string | null>(null);
  const load = useCallback(async () => {
    try {
      const d = await portalApi<ContentData>('/api/portal/content');
      setData(d); setError('');
      if (cacheKey.current) writeCache(cacheKey.current, d);
    } catch (e) { setError(e instanceof Error ? e.message : 'Could not load'); }
  }, []);
  useEffect(() => {
    // Show what this phone loaded last time straight away, then the fresh copy.
    supabasePortal.auth.getSession().then(({ data: { session } }) => {
      if (session) {
        cacheKey.current = `thrive-content-${session.user.id}`;
        const cached = readCache<ContentData>(cacheKey.current);
        if (cached) setData((cur) => cur ?? cached);
      }
      return portalApi<ContentData>('/api/portal/content').then((d) => {
        setData(d);
        if (cacheKey.current) writeCache(cacheKey.current, d);
      });
    }).catch((e) => setError(e instanceof Error ? e.message : 'Could not load'));
  }, []);

  const waiting = data?.posts.filter((p) => p.status === 'sent') ?? [];
  // Opens on what needs them: a post to approve, else Send.
  const current: Tab = tab ?? (focusPost || waiting.length ? 'approve' : 'send');

  const scrolled = useRef(false);
  useEffect(() => {
    if (!focusPost || !data || scrolled.current) return;
    scrolled.current = true;
    setTimeout(() => document.getElementById(`post-${focusPost}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 80);
  }, [focusPost, data]);

  const tabs: { id: Tab; label: string; count?: number }[] = [
    { id: 'send', label: 'Send' },
    { id: 'approve', label: 'Approve', count: waiting.length },
    { id: 'sent', label: 'Sent' },
  ];
  const go = (t: Tab) => { setTab(t); window.scrollTo({ top: 0, behavior: 'smooth' }); };

  return (
    <div className={`${s.tool} ${mode === 'app' ? s.inApp : ''}`}>
      {mode === 'portal' ? (
        <div className={s.tabs} role="tablist" aria-label="Content">
          {tabs.map((t) => (
            <button key={t.id} type="button" role="tab" aria-selected={current === t.id} className={`${s.tab} ${current === t.id ? s.tabOn : ''}`} onClick={() => go(t.id)}>
              {t.label}{t.count ? <span className={s.badge}>{t.count}</span> : null}
            </button>
          ))}
        </div>
      ) : (
        <nav className={s.appTabs} aria-label="Content">
          {tabs.map((t) => (
            <button key={t.id} type="button" aria-current={current === t.id ? 'page' : undefined} className={`${s.appTab} ${current === t.id ? s.appTabOn : ''}`} onClick={() => go(t.id)}>
              {Icon[t.id]}
              {t.label}
              {t.count ? <span className={s.badge}>{t.count}</span> : null}
            </button>
          ))}
        </nav>
      )}

      {error && <p className={s.err}>{error}</p>}
      {!data && !error && <p className={s.muted}>Loading…</p>}

      {data && current === 'send' && <SendTab data={data} reload={load} />}
      {data && current === 'approve' && <ApproveTab data={data} reload={load} onSend={() => go('send')} />}
      {data && current === 'sent' && <SentTab uploads={data.uploads} onSend={() => go('send')} />}
    </div>
  );
}

// ------------------------------------------------------------ send

type Pick = { key: string; file: File; url: string; sent: number; state: 'waiting' | 'sending' | 'done' | 'failed'; error?: string };

function SendTab({ data, reload }: { data: ContentData; reload: () => Promise<void> }) {
  const defaultProject = data.projects.find((p) => p.social)?.id ?? (data.projects.length === 1 ? data.projects[0].id : '');
  const [picks, setPicks] = useState<Pick[]>([]);
  const [note, setNote] = useState('');
  const [project, setProject] = useState(defaultProject);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [done, setDone] = useState<number | null>(null);
  const [over, setOver] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const urls = useRef<string[]>([]);

  // Free the previews when leaving.
  useEffect(() => () => { urls.current.forEach((u) => URL.revokeObjectURL(u)); }, []);
  // Leaving mid-upload loses the rest: ask first.
  useEffect(() => {
    if (!busy) return;
    const warn = (e: BeforeUnloadEvent) => { e.preventDefault(); };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [busy]);

  function add(files: FileList | File[] | null) {
    if (!files) return;
    setErr(''); setDone(null);
    const next = [...picks];
    const problems: string[] = [];
    for (const f of Array.from(files)) {
      const p = contentFileProblem(f);
      if (p) { problems.push(p); continue; }
      if (next.length >= MAX_FILES) { problems.push(`You can send up to ${MAX_FILES} at a time.`); break; }
      const url = URL.createObjectURL(f);
      urls.current.push(url);
      next.push({ key: `${f.name}-${f.size}-${f.lastModified}-${Math.random()}`, file: f, url, sent: 0, state: 'waiting' });
    }
    setPicks(next);
    if (problems.length) setErr([...new Set(problems)].join(' '));
    if (input.current) input.current.value = '';
  }

  function remove(key: string) {
    setPicks((cur) => {
      const gone = cur.find((x) => x.key === key);
      if (gone) URL.revokeObjectURL(gone.url);
      return cur.filter((x) => x.key !== key);
    });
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
      await eachLimit(todo, PARALLEL_UPLOADS, async (pick, i) => {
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
      });
      if (ok) {
        await portalApi('/api/portal/content', { body: { action: 'done', batch_id: started.batch_id } }).catch(() => undefined);
        void portalTrack('action', { label: `Sent content (${ok})` });
        await reload();
      }
      if (ok === todo.length) {
        setPicks((cur) => { cur.forEach((p) => URL.revokeObjectURL(p.url)); return []; });
        setNote('');
        setDone(ok);
      } else if (ok) {
        setPicks((cur) => cur.filter((p) => p.state !== 'done'));
        setErr(`${ok} of ${todo.length} sent. Tap Try Again for the rest.`);
      } else {
        setErr('Nothing finished uploading. Check your connection and try again.');
      }
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Could not start the upload');
    }
    setBusy(false);
  }

  if (!data.ready) {
    return (
      <div className={s.card}>
        <h2 className={s.h2}>Send Me Your Videos And Photos</h2>
        <p className={s.lead}>Uploading here isn’t switched on just yet. For now, text or email them to me and I’ll take it from there.</p>
      </div>
    );
  }

  if (done !== null) {
    return (
      <div className={s.success}>
        <h2 className={s.h2}>Got {done === 1 ? 'It' : `All ${done}`}. Thank You!</h2>
        <p style={{ margin: 0, fontSize: 15, maxWidth: 360 }}>I’ll let you know when there’s a post for you to approve.</p>
        <button type="button" className={`${s.btn} ${s.primary}`} onClick={() => setDone(null)}>Send More</button>
      </div>
    );
  }

  const total = picks.reduce((n, p) => n + p.file.size, 0);
  const sent = picks.reduce((n, p) => n + (p.state === 'done' ? p.file.size : p.sent), 0);
  const left = picks.filter((p) => p.state !== 'done').length;

  return (
    <div style={{ display: 'grid', gap: 18 }}>
      <input ref={input} type="file" accept={CONTENT_ACCEPT} multiple hidden onChange={(e) => add(e.target.files)} />

      {picks.length === 0 ? (
        <>
          <div>
            <h2 className={s.h2}>Send Me Your Content</h2>
            <p className={s.lead}>Videos and photos straight from your camera roll, full quality and any length. They come straight to me and I’ll turn them into posts for you to approve.</p>
          </div>
          <button type="button" className={`${s.drop} ${over ? s.dropOver : ''}`} style={{ width: '100%' }} onClick={() => input.current?.click()}
            onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)}
            onDrop={(e) => { e.preventDefault(); setOver(false); add(e.dataTransfer.files); }}>
            <span className={s.dropIcon}>{Icon.camera}</span>
            <span className={s.dropTitle}>Choose Videos & Photos</span>
            <span className={s.muted}>From your camera roll{typeof window !== 'undefined' && window.matchMedia('(hover: hover)').matches ? ', or drop them here' : ''}</span>
          </button>
        </>
      ) : (
        <>
          <div>
            <h2 className={s.h2}>{picks.length} {picks.length === 1 ? 'File' : 'Files'} Ready</h2>
            <p className={s.lead}>{sizeLabel(total)} in all. Tap × to take one out.</p>
          </div>
          <div className={s.picks}>
            {picks.map((p) => {
              const video = kindOf(p.file.type, p.file.name) === 'video';
              const pct = p.file.size ? Math.round(((p.state === 'done' ? p.file.size : p.sent) / p.file.size) * 100) : 0;
              return (
                <div key={p.key} className={s.pick}>
                  <span aria-hidden style={{ position: 'absolute', inset: 0, display: 'grid', placeItems: 'center', fontSize: 26 }}>{video ? '🎬' : '📷'}</span>
                  {video
                    ? <video src={`${p.url}#t=0.1`} muted playsInline preload="metadata" style={{ position: 'relative' }} />
                    : <img src={p.url} alt="" style={{ position: 'relative' }} />}
                  {video && <span className={s.pickKind}>Video · {sizeLabel(p.file.size)}</span>}
                  {!busy && p.state !== 'done' && <button type="button" className={s.pickX} aria-label={`Remove ${p.file.name}`} onClick={() => remove(p.key)}>×</button>}
                  {p.state === 'sending' && <div className={s.pickOverlay}>{pct}%</div>}
                  {p.state === 'waiting' && busy && <div className={s.pickOverlay} style={{ fontSize: 13 }}>Waiting</div>}
                  {p.state === 'done' && <div className={`${s.pickOverlay} ${s.pickDone}`}>✓</div>}
                  {p.state === 'failed' && <div className={`${s.pickOverlay} ${s.pickFailed}`}>Didn’t finish</div>}
                  {p.state === 'sending' && <div className={s.pickBar}><span style={{ width: `${pct}%` }} /></div>}
                </div>
              );
            })}
            {!busy && picks.length < MAX_FILES && (
              <button type="button" className={s.addMore} style={{ width: '100%' }} onClick={() => input.current?.click()}>+ Add More</button>
            )}
          </div>

          {data.projects.length > 1 && (
            <div className={s.field}>
              <span className={s.label}>For Which Project?</span>
              <div className={s.chips}>
                {data.projects.map((p) => (
                  <button key={p.id} type="button" disabled={busy} className={`${s.chip} ${project === p.id ? s.chipOn : ''}`} onClick={() => setProject(p.id)}>{p.name}</button>
                ))}
                <button type="button" disabled={busy} className={`${s.chip} ${project === '' ? s.chipOn : ''}`} onClick={() => setProject('')}>Not Sure</button>
              </div>
            </div>
          )}

          <label className={s.field}>
            <span className={s.label}>Anything I Should Know? <span className={s.muted} style={{ fontWeight: 500 }}>(Optional)</span></span>
            <textarea className={s.textarea} value={note} disabled={busy} onChange={(e) => setNote(e.target.value)}
              placeholder="What’s happening in these, caption ideas, a day you’d like it posted…" />
          </label>

          <div className={s.sendBar}>
            {busy && (
              <div className={s.progress}>
                <div className={s.bar}><span style={{ width: `${total ? Math.round((sent / total) * 100) : 0}%` }} /></div>
                <span className={s.muted}>Sending {sizeLabel(sent)} of {sizeLabel(total)}. Keep this open until it’s done.</span>
              </div>
            )}
            {err && <p className={s.err}>{err}</p>}
            <button type="button" className={`${s.btn} ${s.primary} ${s.full}`} disabled={busy || !left} onClick={send}>
              {busy ? 'Sending…' : picks.some((p) => p.state === 'failed') ? 'Try Again' : `Send ${left === 1 ? 'It' : `All ${left}`} To Lauren`}
            </button>
          </div>
        </>
      )}
      {picks.length === 0 && err && <p className={s.err}>{err}</p>}
    </div>
  );
}

// ------------------------------------------------------------ approve

function PostMedia({ post }: { post: ContentPost }) {
  return (
    <div style={{ display: 'grid', gap: 8 }}>
      <div className={s.media}>
        {post.files.map((f) => {
          const m = f.media;
          const video = kindOf(f.mime, f.name) === 'video';
          if (!m?.src && !m?.thumb) return <div key={f.item_id} className={s.mediaItem} style={{ display: 'grid', placeItems: 'center', color: '#fff', minHeight: 200 }}>{f.name}</div>;
          return video && m?.src
            ? <video key={f.item_id} className={s.mediaItem} src={m.src} poster={m.thumb ?? undefined} controls playsInline preload="metadata" />
            : <img key={f.item_id} className={s.mediaItem} src={m?.thumb ?? m?.src ?? ''} alt={f.name} />;
        })}
      </div>
      {post.files.length > 1 && <div className={s.dots} aria-label={`${post.files.length} slides, swipe to see them`}>{post.files.map((f) => <span key={f.item_id} />)}</div>}
    </div>
  );
}

function ApproveTab({ data, reload, onSend }: { data: ContentData; reload: () => Promise<void>; onSend: () => void }) {
  const waiting = data.posts.filter((p) => p.status === 'sent');
  const others = data.posts.filter((p) => p.status !== 'sent');
  return (
    <div style={{ display: 'grid', gap: 18 }}>
      {waiting.length === 0 ? (
        <div className={s.empty}>
          <h2 className={s.h3}>Nothing To Approve Right Now</h2>
          <p className={s.muted} style={{ margin: 0, maxWidth: 320 }}>When I make a post from your content, it’ll show up here and I’ll text or email you.</p>
          <button type="button" className={`${s.btn} ${s.primary}`} style={{ marginTop: 8 }} onClick={onSend}>Send Me Content</button>
        </div>
      ) : (
        <>
          <div>
            <h2 className={s.h2}>{waiting.length === 1 ? 'A Post For You To Approve' : `${waiting.length} Posts For You To Approve`}</h2>
            <p className={s.lead}>Take a look. Approve it, or tell me what to change.</p>
          </div>
          {waiting.map((p) => <ApproveCard key={p.id} post={p} reload={reload} />)}
        </>
      )}
      {others.length > 0 && (
        <div className={s.card}>
          <h2 className={s.h3}>Earlier Posts</h2>
          <div className={s.rows}>
            {others.map((p) => {
              const f = p.files[0];
              return (
                <div key={p.id} id={`post-${p.id}`} className={s.row}>
                  {f?.media?.thumb ? <img className={s.rowThumb} src={f.media.thumb} alt="" /> : <span className={s.rowThumb} />}
                  <div className={s.rowMain}>
                    <span className={s.rowTitle}>{p.title}</span>
                    <span style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
                      <span className={s.pill} style={POST_PILL[p.status]}>{CLIENT_POST_LABEL[p.status]}</span>
                      <span className={s.muted}>
                        {p.status === 'changes' ? 'I’m making your changes' : p.status === 'posted' && p.posted_at ? dayKey(p.posted_at) : p.post_on ? `Going up ${longDay(p.post_on)}` : p.platforms.join(', ')}
                      </span>
                    </span>
                  </div>
                  {p.post_url && <a href={p.post_url} target="_blank" rel="noreferrer" className={s.btn} style={{ minHeight: 38, padding: '0 14px', fontSize: 13 }}>See It</a>}
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}

function ApproveCard({ post: p, reload }: { post: ContentPost; reload: () => Promise<void> }) {
  const [asking, setAsking] = useState(false);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  async function respond(answer: 'approve' | 'changes') {
    setBusy(true); setErr('');
    try {
      await portalApi('/api/portal/content', { body: { action: 'respond', post_id: p.id, answer, note: note.trim() || null } });
      void portalTrack('action', { label: answer === 'approve' ? 'Approved a post' : 'Asked for post changes' });
      await reload();
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Could not send');
      setBusy(false);
    }
  }

  return (
    <section id={`post-${p.id}`} className={s.card} style={{ scrollMarginTop: 16 }}>
      <div className={`${s.post} ${s.postWide}`}>
        <PostMedia post={p} />
        <div style={{ display: 'grid', gap: 12, alignContent: 'start' }}>
          <div style={{ display: 'grid', gap: 6 }}>
            <h3 className={s.h3} style={{ fontSize: 20 }}>{p.title}</h3>
            <div className={s.meta}>
              {p.platforms.map((pl) => <span key={pl} className={s.pill} style={{ background: '#f4f4f4' }}>{pl}</span>)}
              {p.post_on && <span className={s.muted}>Going up {longDay(p.post_on)}</span>}
            </div>
          </div>
          {p.caption && (
            <div style={{ display: 'grid', gap: 4 }}>
              <span className={s.label}>Caption</span>
              <p className={s.caption}>{p.caption}</p>
            </div>
          )}
          {asking ? (
            <div style={{ display: 'grid', gap: 10 }}>
              <textarea className={s.textarea} value={note} onChange={(e) => setNote(e.target.value)} autoFocus
                placeholder="What would you like changed? The caption, a part of the video, the music…" />
              <div className={s.actions}>
                <button type="button" className={s.btn} disabled={busy} onClick={() => setAsking(false)}>Back</button>
                <button type="button" className={`${s.btn} ${s.primary}`} disabled={busy || !note.trim()} onClick={() => respond('changes')}>{busy ? 'Sending…' : 'Send'}</button>
              </div>
            </div>
          ) : (
            <div className={s.actions}>
              <button type="button" className={s.btn} disabled={busy} onClick={() => setAsking(true)}>Ask For Changes</button>
              <button type="button" className={`${s.btn} ${s.primary}`} disabled={busy} onClick={() => respond('approve')}>{busy ? 'Saving…' : 'Approve'}</button>
            </div>
          )}
          {err && <p className={s.err}>{err}</p>}
        </div>
      </div>
    </section>
  );
}

// ------------------------------------------------------------ sent

function SentTab({ uploads, onSend }: { uploads: ContentUpload[]; onSend: () => void }) {
  if (!uploads.length) {
    return (
      <div className={s.empty}>
        <h2 className={s.h3}>Nothing Sent Yet</h2>
        <p className={s.muted} style={{ margin: 0 }}>What you send shows up here, with what I’m doing with it.</p>
        <button type="button" className={`${s.btn} ${s.primary}`} style={{ marginTop: 8 }} onClick={onSend}>Send Me Content</button>
      </div>
    );
  }
  const days: { day: string; items: ContentUpload[] }[] = [];
  for (const u of uploads) {
    const day = dayKey(u.created_at);
    const d = days.find((x) => x.day === day);
    if (d) d.items.push(u); else days.push({ day, items: [u] });
  }
  return (
    <div style={{ display: 'grid', gap: 14 }}>
      <div>
        <h2 className={s.h2}>What You’ve Sent</h2>
        <p className={s.lead}>{uploads.length} {uploads.length === 1 ? 'file' : 'files'}, newest first.</p>
      </div>
      {days.map((d) => (
        <div key={d.day} style={{ display: 'grid', gap: 8 }}>
          <p className={s.dayHead}>{d.day}</p>
          {d.items[0].note && <p className={s.quote} style={{ borderColor: '#e50586' }}>{d.items[0].note}</p>}
          <div className={s.sentGrid}>
            {d.items.map((u) => (
              <div key={u.id} className={s.sentItem}>
                <div className={s.sentThumb}>
                  {u.media?.thumb ? <img src={u.media.thumb} alt={u.file_name} /> : <span aria-hidden style={{ fontSize: 24 }}>{u.kind === 'video' ? '🎬' : '📷'}</span>}
                  {u.kind === 'video' && u.media?.thumb && <span className={s.pickKind}>Video</span>}
                </div>
                <span className={s.sentStatus}>{CLIENT_UPLOAD_LABEL[u.status]}</span>
              </div>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}
