'use client';

// Thrive's own Instagram and Facebook (migration 102): what's planned and
// posted on a calendar, drafts, and the editor. Clients' posts are in Client content.

import { Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import p from '../proposals/proposals.module.css';
import w from '../crm/workspace.module.css';
import s from './social.module.css';
import { apiGet } from '../proposals/adminApi';
import { formatWhen } from '@/lib/scheduleTime';
import { PLATFORM_LABEL, STATUS_LABEL, postTime, postTitle, type Connection, type SocialPost } from '@/lib/socialPosts';
import { Editor } from './Editor';
import { Thumb } from './Thumb';

type Data = { posts: SocialPost[]; connection: Connection };
type Tab = 'calendar' | 'drafts' | 'posted';

export default function Page() {
  return <Suspense fallback={null}><SocialPage /></Suspense>;
}

const sameDay = (a: Date, b: Date) => a.toDateString() === b.toDateString();
const clock = (at: string) => new Date(at).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
const soon = (iso: string) => new Date(iso).getTime() - Date.now() < 10 * 86_400_000;

function SocialPage() {
  const router = useRouter();
  const params = useSearchParams();
  const openId = params.get('post');
  const isNew = params.get('new') !== null;
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState('');
  const [tab, setTab] = useState<Tab>('calendar');
  const [month, setMonth] = useState(() => { const d = new Date(); return new Date(d.getFullYear(), d.getMonth(), 1); });

  const reload = useCallback(async () => {
    try { setData(await apiGet<Data>('/api/social')); setError(''); } catch (e) { setError(e instanceof Error ? e.message : 'Could not load'); }
  }, []);
  useEffect(() => {
    let off = false;
    apiGet<Data>('/api/social').then((d) => { if (!off) setData(d); }).catch((e) => { if (!off) setError(e instanceof Error ? e.message : 'Could not load'); });
    return () => { off = true; };
  }, []);
  // While one is going out, keep looking.
  const busy = !!data?.posts.some((x) => x.status === 'publishing');
  useEffect(() => {
    if (!busy) return;
    const t = setInterval(() => void reload(), 6000);
    return () => clearInterval(t);
  }, [busy, reload]);

  const days = useMemo(() => {
    const first = new Date(month);
    first.setDate(1 - first.getDay());
    const last = new Date(month.getFullYear(), month.getMonth() + 1, 0);
    const n = Math.ceil((month.getDay() + last.getDate()) / 7) * 7;
    return Array.from({ length: n }, (_, i) => new Date(first.getFullYear(), first.getMonth(), first.getDate() + i));
  }, [month]);

  const open = (id: string) => router.push(`/admin/social?post=${id}`);
  const start = (day?: Date) => router.push(`/admin/social?new=${day ? `${day.getFullYear()}-${day.getMonth() + 1}-${day.getDate()}` : '1'}`);

  if (!data) return <div className={w.page}><h1 className={w.title}>Social posts</h1><p className={error ? s.warn : w.muted} style={{ marginTop: 16 }}>{error || 'Loading…'}</p></div>;
  const { posts, connection: c } = data;

  if (openId || isNew) {
    const post = openId ? posts.find((x) => x.id === openId) : null;
    if (openId && !post) return <div className={w.page}><p className={w.muted}>That post isn’t here any more. <button type="button" className={p.btn} onClick={() => router.push('/admin/social')}>Back to social posts</button></p></div>;
    return <Editor key={`${openId ?? params.get('new')}`} post={post ?? null} day={params.get('new')} connection={c} reload={reload} />;
  }

  const drafts = posts.filter((x) => x.status === 'draft');
  const broken = posts.filter((x) => x.status === 'failed' || x.status === 'partial');
  const posted = posts.filter((x) => x.status === 'posted' || x.status === 'partial').sort((a, b) => (b.posted_at ?? '').localeCompare(a.posted_at ?? ''));
  const planned = posts.filter((x) => postTime(x) && x.status !== 'draft').sort((a, b) => postTime(a)!.localeCompare(postTime(b)!));
  const upcoming = planned.filter((x) => x.status === 'scheduled');
  const today = new Date();
  const move = (n: number) => setMonth(new Date(month.getFullYear(), month.getMonth() + n, 1));

  const row = (x: SocialPost) => (
    <button key={x.id} type="button" className={s.row} onClick={() => open(x.id)}>
      <Thumb media={x.media[0]} className={s.thumb} />
      <span className={s.rowText}>
        <strong>{postTitle(x)}</strong>
        <span className={w.muted}>{[x.platforms.map((y) => PLATFORM_LABEL[y]).join(' + '), postTime(x) && formatWhen(postTime(x))].filter(Boolean).join(' · ')}</span>
      </span>
      <span className={`${w.pill} ${x.status === 'posted' ? w.pillClient : x.status === 'draft' ? w.pillMuted : x.status === 'scheduled' || x.status === 'publishing' ? w.pillBlue : w.pillProspect}`}>{STATUS_LABEL[x.status]}</span>
    </button>
  );

  return (
    <div className={w.page}>
      <div className={w.head}>
        <div>
          <h1 className={w.title}>Social posts</h1>
          <p className={w.sub}>Thrive’s own Instagram and Facebook. {c.page && <>Connected to {c.page}{c.instagram && ` and @${c.instagram}`}.</>}</p>
        </div>
        <div className={w.headActions}><button type="button" className={`${p.btn} ${p.btnPrimary}`} onClick={() => start()}>+ New post</button></div>
      </div>

      {error && <p className={s.warn} role="alert">{error}</p>}
      {c.problem && <p className={s.warn} role="alert">{c.problem}</p>}
      {c.page && !c.instagram && <p className={s.warn}>Facebook is connected, but no Instagram account is linked to that Page. Link it in the Page’s settings (it has to be a professional account).</p>}
      {c.expires_at && soon(c.expires_at) && <p className={s.warn}>Your Meta connection runs out {formatWhen(c.expires_at)}. Make a new token before then so scheduled posts still go out.</p>}
      {!c.configured && (
        <section className={w.card} style={{ marginBottom: 16 }}>
          <div className={w.cardHead}><h2 className={w.cardTitle}>Connect Instagram And Facebook</h2></div>
          <ol className={s.steps}>
            <li>In the Instagram app, make sure Thrive’s account is a professional account and is linked to your Facebook Page.</li>
            <li>At developers.facebook.com, create a business app, then switch it to Live. Until it’s Live, only you can see what it posts.</li>
            <li>In Meta Business settings, add a system user with access to the app, the Page and the Instagram account, and make a token for it.</li>
            <li>Save the token in Vercel as <code>META_ACCESS_TOKEN</code>, then redeploy.</li>
          </ol>
          <p className={w.muted} style={{ margin: 0, padding: '0 20px 18px', fontSize: 13.5 }}>You can write and save drafts before it’s connected.</p>
        </section>
      )}
      {broken.length > 0 && (
        <section className={w.card} style={{ marginBottom: 16 }}>
          <div className={w.cardHead}><h2 className={w.cardTitle}>Needs A Look</h2><span className={w.cardCount}>{broken.length}</span></div>
          {broken.map(row)}
        </section>
      )}

      <div className={w.tabs} role="tablist" aria-label="Social posts">
        {([['calendar', `Calendar · ${upcoming.length} scheduled`], ['drafts', `Drafts · ${drafts.length}`], ['posted', `Posted · ${posted.length}`]] as [Tab, string][]).map(([id, label]) => (
          <button key={id} type="button" role="tab" aria-selected={tab === id} className={`${w.tab} ${tab === id ? w.tabOn : ''}`} onClick={() => setTab(id)}>{label}</button>
        ))}
      </div>

      <section className={w.card}>
        {tab === 'calendar' && (
          <>
            <div className={s.calHead}>
              <h2 className={w.cardTitle}>{month.toLocaleDateString('en-US', { month: 'long', year: 'numeric' })}</h2>
              <button type="button" className={`${p.btn} ${p.btnSmall}`} onClick={() => move(-1)} aria-label="Previous month">←</button>
              <button type="button" className={`${p.btn} ${p.btnSmall}`} onClick={() => setMonth(new Date(today.getFullYear(), today.getMonth(), 1))}>Today</button>
              <button type="button" className={`${p.btn} ${p.btnSmall}`} onClick={() => move(1)} aria-label="Next month">→</button>
            </div>
            <div className={s.cal}>
              {['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map((d) => <div key={d} className={s.dow}>{d}</div>)}
              {days.map((d) => {
                const here = planned.filter((x) => sameDay(new Date(postTime(x)!), d));
                const now = sameDay(d, today);
                return (
                  <div key={d.toDateString()} className={`${s.day} ${d.getMonth() === month.getMonth() ? '' : s.out} ${here.length || now ? '' : s.bare}`}>
                    <button type="button" className={`${s.num} ${now ? s.today : ''}`} onClick={() => start(d)}
                      aria-label={`New post on ${d.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' })}`}>{d.getDate()}</button>
                    {here.map((x) => (
                      <button key={x.id} type="button" className={`${s.chip} ${s[x.status] ?? ''}`} title={`${STATUS_LABEL[x.status]}: ${postTitle(x)}`} onClick={() => open(x.id)}>
                        <Thumb media={x.media[0]} />
                        <span>{clock(postTime(x)!)} {postTitle(x)}</span>
                      </button>
                    ))}
                  </div>
                );
              })}
            </div>
          </>
        )}
        {tab === 'drafts' && (drafts.length ? drafts.map(row) : <p className={w.empty}>No drafts. Start one with New post.</p>)}
        {tab === 'posted' && (posted.length ? posted.map(row) : <p className={w.empty}>Nothing posted from here yet.</p>)}
      </section>
    </div>
  );
}
