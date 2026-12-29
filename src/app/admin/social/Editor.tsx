'use client';

// One social post (102): photos or a video, caption, where it goes and when,
// with a preview. Once it's out (or going out) it can only be read, copied or
// taken off this list.

import { useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import p from '../proposals/proposals.module.css';
import w from '../crm/workspace.module.css';
import s from './social.module.css';
import { apiSend } from '../proposals/adminApi';
import { useCrm } from '../crm/CrmContext';
import { CRON_MINUTES, defaultSendTime, formatWhen, scheduleProblem, toLocalInput } from '@/lib/scheduleTime';
import { storageThumb, storageUrl } from '@/lib/storage';
import {
  MAX_MEDIA, PLATFORMS, PLATFORM_LABEL, SHAPES, STATUS_LABEL, UPLOAD_TYPES, editable, hashtags, postProblems,
  type Connection, type PostInput, type SocialMedia, type SocialPost,
} from '@/lib/socialPosts';
import { PortfolioPhotos } from './PortfolioPhotos';

const inputOf = (x: PostInput): PostInput => ({ caption: x.caption, platforms: x.platforms, shape: x.shape, media: x.media });

function startTime(post: SocialPost | null, day: string | null): string {
  if (post?.scheduled_at && new Date(post.scheduled_at) > new Date()) return toLocalInput(new Date(post.scheduled_at));
  const m = day?.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  const at = m && new Date(+m[1], +m[2] - 1, +m[3], 9);
  return at && at > new Date() ? toLocalInput(at) : defaultSendTime();
}

/** A video's size and length, read in the browser before it's uploaded. */
const readVideo = (file: File) => new Promise<{ width: number; height: number; duration: number }>((done, fail) => {
  const v = document.createElement('video');
  const url = URL.createObjectURL(file);
  const end = () => { clearTimeout(slow); URL.revokeObjectURL(url); };
  const no = () => { end(); fail(new Error('That video couldn’t be read here. Export it as an MP4 and try again.')); };
  const slow = setTimeout(no, 20_000);
  v.preload = 'metadata';
  v.onloadedmetadata = () => { end(); if (v.videoWidth) done({ width: v.videoWidth, height: v.videoHeight, duration: v.duration }); else fail(new Error('That file has no picture in it.')); };
  v.onerror = no;
  v.src = url;
});

const send = (url: string, file: File, onPart: (n: number) => void) => new Promise<void>((done, fail) => {
  const x = new XMLHttpRequest();
  x.open('PUT', url);
  x.setRequestHeader('Content-Type', file.type);
  x.upload.onprogress = (e) => { if (e.lengthComputable) onPart(Math.round((e.loaded / e.total) * 100)); };
  x.onload = () => (x.status < 300 ? done() : fail(new Error(x.status === 413 || /exceeded|too large/i.test(x.responseText) ? 'That file is over your storage plan’s upload limit. Export a smaller one.' : 'The upload didn’t finish. Please try again.')));
  x.onerror = () => fail(new Error('The upload didn’t finish. Please try again.'));
  x.send(file);
});

export function Editor({ post, day, connection, reload }: { post: SocialPost | null; day: string | null; connection: Connection; reload: () => Promise<void> }) {
  const router = useRouter();
  const { notify } = useCrm();
  const [v, setV] = useState<PostInput>(() => (post ? inputOf(post) : { caption: '', platforms: ['instagram', 'facebook'], shape: 'portrait', media: [] }));
  const [saved, setSaved] = useState(() => JSON.stringify(v));
  const [id, setId] = useState(post?.id ?? null);
  const [when, setWhen] = useState(() => startTime(post, day));
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [picking, setPicking] = useState(false);
  const files = useRef<HTMLInputElement>(null);

  const status = post?.status ?? 'draft';
  const open = editable(status);
  const set = (patch: Partial<PostInput>) => setV((c) => ({ ...c, ...patch }));
  const setItem = (n: number, patch: Partial<SocialMedia>) => setV((c) => ({ ...c, media: c.media.map((m, i) => (i === n ? { ...m, ...patch } : m)) }));
  const problems = postProblems(v);
  const dirty = JSON.stringify(v) !== saved;
  const timeProblem = scheduleProblem(new Date(when));
  const unready = !connection.page ? 'Connect Instagram and Facebook first (the steps are on the Social posts page).' : v.platforms.includes('instagram') && !connection.instagram ? 'No Instagram account is linked to your Page yet.' : null;
  const back = () => { if (!dirty || confirm('Leave without saving your changes?')) router.push('/admin/social'); };

  async function run(label: string, what: () => Promise<void>) {
    if (busy) return;
    setBusy(label); setError('');
    try { await what(); } catch (e) { setError(e instanceof Error ? e.message : 'Something went wrong'); }
    setBusy('');
  }

  async function save(): Promise<string> {
    const r = await apiSend<SocialPost>(id ? `/api/social/${id}` : '/api/social', id ? 'PATCH' : 'POST', v);
    setId(r.id);
    setSaved(JSON.stringify(v));
    return r.id;
  }
  const act = (x: string, body: unknown) => apiSend(`/api/social/${x}`, 'POST', body);
  const leave = async (message: string) => { notify(message); await reload(); router.push('/admin/social'); };

  const addFiles = (list: FileList | null) => run('upload', async () => {
    const chosen = [...(list ?? [])].slice(0, MAX_MEDIA - v.media.length);
    for (const [n, file] of chosen.entries()) {
      if (!UPLOAD_TYPES[file.type]) throw new Error(`${file.name}: use a JPG, PNG or WebP photo, or an MP4 or MOV video.`);
      const tell = (part: number) => setBusy(`Uploading ${n + 1} of ${chosen.length}… ${part}%`);
      tell(0);
      const video = file.type.startsWith('video/') ? await readVideo(file) : null;
      const { signedUrl, path } = await apiSend<{ signedUrl: string; path: string }>('/api/social/media', 'POST', { action: 'upload_url', type: file.type, size: file.size });
      await send(signedUrl, file, tell);
      const item: SocialMedia = video ? { path, type: 'video', ...video } : await apiSend<SocialMedia>('/api/social/media', 'POST', { action: 'attach', path });
      setV((c) => ({ ...c, media: [...c.media, item] }));
    }
  });
  const addPortfolio = async (srcs: string[]) => {
    const items = await Promise.all(srcs.map((src) => apiSend<SocialMedia>('/api/social/media', 'POST', { action: 'portfolio', src })));
    setV((c) => ({ ...c, media: [...c.media, ...items] }));
    setPicking(false);
  };
  const shift = (n: number, by: number) => setV((c) => {
    const media = [...c.media];
    [media[n], media[n + by]] = [media[n + by], media[n]];
    return { ...c, media };
  });

  const ratio = SHAPES.find((x) => x.id === v.shape)?.size;
  const first = v.media[0];
  const aspect = first?.type === 'video' ? `${first.width} / ${first.height}` : ratio ? `${ratio[0]} / ${ratio[1]}` : first ? `${first.width} / ${first.height}` : '4 / 5';
  const where = v.platforms.map((x) => PLATFORM_LABEL[x]).join(' and ');
  const btn = p.btn, main = `${p.btn} ${p.btnPrimary}`;
  const results = post ? post.platforms.flatMap((x) => (post.results[x] ? [{ x, r: post.results[x]! }] : [])) : [];
  const unsure = results.some(({ r }) => r.state === 'failed' && r.unsure);

  const postNow = (retry = false) => run('Posting…', async () => {
    const ask = unsure ? 'Meta didn’t confirm the last try, so check your Page first. Posting again could post it twice. Post it anyway?' : retry ? null : `Post this to ${where} now?`;
    if (ask && !confirm(ask)) return;
    const x = retry ? id! : await save();
    await act(x, { action: 'publish' });
    await leave('Posting it now. Photos take a few seconds, videos a few minutes.');
  });

  return (
    <div className={w.page}>
      <button type="button" className={w.cardLink} style={{ border: 0, background: 'none', padding: 0, font: 'inherit', cursor: 'pointer' }} onClick={back}>← Social posts</button>
      <div className={w.head} style={{ marginTop: 10 }}>
        <div>
          <h1 className={w.title}>{post ? 'Social post' : 'New post'}</h1>
          <p className={w.sub}>{STATUS_LABEL[status]}{post?.status === 'scheduled' && ` for ${formatWhen(post.scheduled_at)}`}{post?.posted_at && ` ${formatWhen(post.posted_at)}`}</p>
        </div>
      </div>

      <div className={s.editor}>
        <section className={`${w.card} ${s.form}`}>
          {results.length > 0 && (
            <div>
              {results.map(({ x, r }) => (
                <p key={x} style={{ margin: '0 0 6px', fontSize: 14 }}>
                  <strong>{PLATFORM_LABEL[x]}:</strong>{' '}
                  {r.state === 'posted' ? <>Posted. {r.url && <a href={r.url} target="_blank" rel="noopener noreferrer" style={{ textDecoration: 'underline' }}>See it</a>}</> : r.state === 'failed' ? <span className={s.bad}>{r.error}</span> : 'Working on it…'}
                </p>
              ))}
            </div>
          )}

          {open ? (
            <>
              <div>
                <span className={p.label}>Photos or a video</span>
                <div className={s.actions}>
                  <button type="button" className={btn} disabled={!!busy || v.media.length >= MAX_MEDIA} onClick={() => files.current?.click()}>Upload</button>
                  <button type="button" className={btn} disabled={!!busy || v.media.length >= MAX_MEDIA} onClick={() => setPicking(true)}>From your portfolio</button>
                  <input ref={files} type="file" hidden multiple accept={Object.keys(UPLOAD_TYPES).join(',')} onChange={(e) => { void addFiles(e.target.files); e.target.value = ''; }} />
                </div>
                {v.media.length > 0 && (
                  <div className={s.media}>
                    {v.media.map((m, n) => (
                      <div key={m.path} className={s.item}>
                        {m.type === 'video' ? <video src={`${storageUrl(m.path)}#t=0.5`} muted playsInline preload="metadata" />
                          // eslint-disable-next-line @next/next/no-img-element
                          : <img src={storageThumb(m.path, 400)} alt={m.alt ?? ''} />}
                        <div className={s.itemBar}>
                          <button type="button" disabled={n === 0} aria-label={`Move item ${n + 1} earlier`} onClick={() => shift(n, -1)}>←</button>
                          <button type="button" disabled={n === v.media.length - 1} aria-label={`Move item ${n + 1} later`} onClick={() => shift(n, 1)}>→</button>
                          <button type="button" aria-label={`Remove item ${n + 1}`} onClick={() => set({ media: v.media.filter((_, i) => i !== n) })}>✕</button>
                        </div>
                        {m.type === 'image' && <input className={p.input} value={m.alt ?? ''} maxLength={1000} placeholder="Describe the photo" aria-label={`Description of photo ${n + 1}, for people who can’t see it`} onChange={(e) => setItem(n, { alt: e.target.value })} />}
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {v.media.some((m) => m.type === 'image') && (
                <div>
                  <span className={p.label}>Shape</span>
                  <div className={s.chips} role="group" aria-label="Shape">
                    {SHAPES.map((x) => <button key={x.id} type="button" aria-pressed={v.shape === x.id} className={`${p.filterChip} ${v.shape === x.id ? p.filterChipOn : ''}`} onClick={() => set({ shape: x.id })}>{x.label}</button>)}
                  </div>
                </div>
              )}

              <label>
                <span className={p.label}>Caption</span>
                <textarea className={p.textarea} rows={8} maxLength={5000} value={v.caption} onChange={(e) => set({ caption: e.target.value })} />
                <span className={s.meta}><span>{hashtags(v.caption)} hashtags</span><span>{[...v.caption].length.toLocaleString()} of 2,200</span></span>
              </label>

              <div>
                <span className={p.label}>Post to</span>
                <div className={s.chips} role="group" aria-label="Post to">
                  {PLATFORMS.map((x) => (
                    <button key={x} type="button" aria-pressed={v.platforms.includes(x)} className={`${p.filterChip} ${v.platforms.includes(x) ? p.filterChipOn : ''}`}
                      onClick={() => set({ platforms: PLATFORMS.filter((y) => (y === x ? !v.platforms.includes(x) : v.platforms.includes(y))) })}>{PLATFORM_LABEL[x]}</button>
                  ))}
                </div>
              </div>

              <label>
                <span className={p.label}>When (your time)</span>
                <input type="datetime-local" className={p.input} value={when} step={CRON_MINUTES * 60} onChange={(e) => setWhen(e.target.value)} />
                <span className={p.hint}>{timeProblem ?? `Goes out within ${CRON_MINUTES} minutes of this time.`}</span>
              </label>

              {(v.media.length > 0 || v.caption.trim()) && problems.map((x) => <p key={x} className={s.bad}>{x}</p>)}
              {unready && <p className={w.muted} style={{ margin: 0, fontSize: 13.5 }}>{unready} You can save a draft now.</p>}
              {error && <p className={s.bad} role="alert">{error}</p>}

              <div className={s.actions}>
                <button type="button" className={main} disabled={!!busy || problems.length > 0 || !!unready || !!timeProblem} onClick={() => void run('Scheduling…', async () => {
                  const x = await save();
                  await act(x, { action: 'schedule', at: new Date(when).toISOString() });
                  await leave(`Scheduled for ${formatWhen(new Date(when).toISOString())}.`);
                })}>{status === 'scheduled' ? 'Save and reschedule' : 'Schedule it'}</button>
                <button type="button" className={btn} disabled={!!busy || problems.length > 0 || !!unready} onClick={() => void postNow()}>Post now</button>
                {status === 'scheduled'
                  ? <button type="button" className={btn} disabled={!!busy} onClick={() => void run('Saving…', async () => { await act(id!, { action: 'unschedule' }); await save(); await leave('Unscheduled. It’s in your drafts.'); })}>Unschedule</button>
                  : <button type="button" className={btn} disabled={!!busy || !dirty} onClick={() => void run('Saving…', async () => { await save(); await leave('Draft saved.'); })}>Save draft</button>}
                {busy && <span className={w.muted} role="status">{busy === 'upload' ? 'Getting ready…' : busy}</span>}
              </div>
            </>
          ) : (
            <>
              {error && <p className={s.bad} role="alert">{error}</p>}
              <div className={s.actions}>
                {status === 'partial' && <button type="button" className={main} disabled={!!busy} onClick={() => void postNow(true)}>Try the rest again</button>}
                {status === 'publishing' && <span className={w.muted} role="status">It’s going out now. Videos can take a few minutes.</span>}
              </div>
            </>
          )}

          {id && status !== 'publishing' && (
            <div className={s.actions}>
              <button type="button" className={`${btn} ${p.btnSmall}`} disabled={!!busy || dirty} onClick={() => void run('Copying…', async () => {
                const copy = await apiSend<SocialPost>(`/api/social/${id}`, 'POST', { action: 'duplicate' });
                await reload(); notify('Copied to a new draft.'); router.push(`/admin/social?post=${copy.id}`);
              })}>Make a copy</button>
              <button type="button" className={`${btn} ${p.btnSmall} ${p.btnDanger}`} disabled={!!busy} onClick={() => {
                const out = status === 'posted' || status === 'partial';
                if (confirm(out ? 'Take this off the list? It stays on Instagram and Facebook.' : 'Delete this post?')) void run('Deleting…', async () => { await apiSend(`/api/social/${id}`, 'DELETE'); await leave(out ? 'Taken off the list.' : 'Deleted.'); });
              }}>{status === 'posted' || status === 'partial' ? 'Take off the list' : 'Delete'}</button>
            </div>
          )}
        </section>

        <aside className={`${w.card} ${s.preview}`} aria-label="Preview">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <div className={s.who}><img src="/new-thrive/logo-mark-blk.svg" alt="" />{connection.instagram ?? connection.page ?? 'thrivecreativestudio_'}</div>
          {v.media.length ? (
            <div className={s.strip} tabIndex={0} aria-label="Photos in order">
              {v.media.map((m) => (m.type === 'video' ? <video key={m.path} src={storageUrl(m.path)} controls playsInline preload="metadata" style={{ aspectRatio: aspect }} />
                // eslint-disable-next-line @next/next/no-img-element
                : <img key={m.path} src={storageThumb(m.path, 1000)} alt={m.alt ?? ''} style={{ aspectRatio: aspect }} />))}
            </div>
          ) : <div className={s.none}>Your photo or video shows here</div>}
          <p className={s.words}>{v.caption || <span className={w.muted}>Your caption shows here.</span>}</p>
        </aside>
      </div>

      {picking && <PortfolioPhotos max={MAX_MEDIA - v.media.length} onClose={() => setPicking(false)} onAdd={addPortfolio} />}
    </div>
  );
}
