// Publishing Thrive's posts to Instagram and Facebook (102). Server only.
//
// Never twice: a run claims the post, and `results` is saved before and after
// every step. 'sending' is saved just before the call that makes it public. If
// a run dies there, Instagram's container says whether it went out; Facebook
// can't, so that's marked unsure for Lauren to look, never retried by itself.
// A video Instagram is still processing is let go and picked up by the next
// run (Vercel Cron, every five minutes: /api/cron/social).

import 'server-only';
import sharp from 'sharp';
import type { SupabaseClient } from '@supabase/supabase-js';
import { tellLauren } from './agencyNotify';
import { MetaError, NoAnswer, graph, metaAccounts, type Accounts } from './metaGraph';
import { SITE_URL } from './seo';
import { PLATFORM_LABEL, SHAPES, finalStatus, postProblems, postTitle, type Platform, type PlatformResult, type SocialPost } from './socialPosts';
import { storageUrl } from './storage';

export const SOCIAL_BUCKET = 'course-media';
/** Longer than a run can last (maxDuration 300), so a claim this old is dead. */
const STALE_MS = 6 * 60_000;
/** A post this late is more surprise than post. */
const MISSED_MS = 24 * 3_600_000;
const PROCESSING_MS = 40 * 60_000;

type Row = SocialPost & { claimed_at: string | null; rendered: string[] | null };
type Step = 'done' | 'later';
class Later extends Error {}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const iso = () => new Date().toISOString();

/** Every photo as a JPEG in the chosen shape, in public storage while Meta fetches it. */
async function render(db: SupabaseClient, post: Row): Promise<string[]> {
  const size = SHAPES.find((s) => s.id === post.shape)?.size;
  return Promise.all(post.media.map(async (m) => {
    if (m.type === 'video') return m.path;
    const { data, error } = await db.storage.from(SOCIAL_BUCKET).download(m.path);
    if (error || !data) throw new MetaError('One of the photos is missing. Add it again.', null, false);
    const img = sharp(Buffer.from(await data.arrayBuffer())).rotate();
    const jpeg = await (size ? img.resize(size[0], size[1], { fit: 'cover' }) : img.resize({ width: 1440, height: 1800, fit: 'inside', withoutEnlargement: true }))
      .flatten({ background: '#ffffff' }).toColourspace('srgb').jpeg({ quality: 90 }).toBuffer();
    const path = `social/out/${crypto.randomUUID()}.jpg`;
    const up = await db.storage.from(SOCIAL_BUCKET).upload(path, jpeg, { contentType: 'image/jpeg' });
    if (up.error) throw new MetaError('Couldn’t get the photos ready. Try again.', null, false);
    return path;
  }));
}

type Ctx = { post: Row; urls: string[]; accounts: Accounts; r: PlatformResult; save: () => Promise<void>; pollUntil: number };

async function instagram({ post, urls, accounts, r, save, pollUntil }: Ctx): Promise<Step> {
  const ig = accounts.instagram;
  if (!ig) throw new MetaError('No Instagram account is linked to your Facebook Page. Link it in Page settings, then try again.', null, false);
  const token = accounts.page.token;
  const make = async (params: Record<string, string>) => (await graph<{ id: string }>('POST', `${ig.id}/media`, token, params)).id;
  const posted = async (id?: string) => {
    const at = id ? await graph<{ permalink?: string }>('GET', id, token, { fields: 'permalink' }).catch(() => null) : null;
    Object.assign(r, { state: 'posted', id, url: at?.permalink ?? `https://www.instagram.com/${ig.username}/` });
  };

  if (!r.container) {
    const video = post.media[0].type === 'video';
    const many = post.media.length > 1;
    r.since = iso();
    if (many) {
      r.children ??= [];
      for (let n = r.children.length; n < post.media.length; n++) {
        const alt = post.media[n].alt?.trim();
        r.children.push(await make({ image_url: storageUrl(urls[n]), is_carousel_item: 'true', ...(alt ? { alt_text: alt } : {}) }));
        await save();
      }
    }
    const alt = post.media[0].alt?.trim();
    r.container = await make({
      caption: post.caption,
      ...(many ? { media_type: 'CAROUSEL', children: r.children!.join(',') }
        : video ? { media_type: 'REELS', video_url: storageUrl(urls[0]), share_to_feed: 'true' }
          : { image_url: storageUrl(urls[0]), ...(alt ? { alt_text: alt } : {}) }),
    });
    await save();
  }

  for (;;) {
    const c = await graph<{ status_code: string; status?: string }>('GET', r.container, token, { fields: 'status_code,status' });
    if (c.status_code === 'PUBLISHED') { await posted(); return 'done'; }
    if (c.status_code === 'FINISHED') break;
    if (c.status_code !== 'IN_PROGRESS') {
      throw new MetaError(c.status_code === 'EXPIRED' ? 'Instagram took too long and dropped it. Try again.'
        : `Instagram couldn’t use ${post.media[0].type === 'video' ? 'this video' : 'these photos'}${c.status ? ` (${c.status.slice(0, 200)})` : ''}.`, null, false);
    }
    if (Date.now() - new Date(r.since ?? 0).getTime() > PROCESSING_MS) throw new MetaError('Instagram never finished processing it. Try again, or export the video as an MP4 first.', null, false);
    if (Date.now() > pollUntil) return 'later';
    await wait(post.media[0].type === 'video' ? 10_000 : 2_000);
  }

  r.state = 'sending';
  await save();
  let out: { id: string };
  try {
    out = await graph<{ id: string }>('POST', `${ig.id}/media_publish`, token, { creation_id: r.container });
  } catch (e) {
    // No clear answer: the next run asks the container whether it went out.
    if (e instanceof NoAnswer || (e instanceof MetaError && (e.unsure || e.code === 9007))) return 'later';
    throw e;
  }
  await posted(out.id);
  return 'done';
}

async function facebook({ post, urls, accounts: { page }, r, save }: Ctx): Promise<Step> {
  if (r.state === 'sending') throw new NoAnswer();
  const call = <T,>(edge: string, params: Record<string, string>) => graph<T>('POST', `${page.id}/${edge}`, page.token, params);
  const alt = (n: number): Record<string, string> => { const a = post.media[n].alt?.trim(); return a ? { alt_text_custom: a } : {}; };
  const many = post.media.length > 1;
  if (many) {
    r.children ??= [];
    for (let n = r.children.length; n < post.media.length; n++) {
      r.children.push((await call<{ id: string }>('photos', { url: storageUrl(urls[n]), published: 'false', ...alt(n) })).id);
      await save();
    }
  }
  r.state = 'sending';
  await save();
  let id: string;
  if (!post.media.length) {
    const link = post.caption.match(/https?:\/\/[^\s)]+/)?.[0];
    id = (await call<{ id: string }>('feed', { message: post.caption, ...(link ? { link } : {}) })).id;
  } else if (many) {
    id = (await call<{ id: string }>('feed', { message: post.caption, ...Object.fromEntries(r.children!.map((x, n) => [`attached_media[${n}]`, JSON.stringify({ media_fbid: x })])) })).id;
  } else if (post.media[0].type === 'video') {
    id = (await call<{ id: string }>('videos', { file_url: storageUrl(urls[0]), description: post.caption })).id;
  } else {
    const p = await call<{ id: string; post_id?: string }>('photos', { url: storageUrl(urls[0]), caption: post.caption, ...alt(0) });
    id = p.post_id ?? p.id;
  }
  const at = await graph<{ permalink_url?: string }>('GET', id, page.token, { fields: 'permalink_url' }).catch(() => null);
  const url = at?.permalink_url;
  Object.assign(r, { state: 'posted', id, url: url ? (url.startsWith('http') ? url : `https://www.facebook.com${url}`) : `https://www.facebook.com/${id}` });
  return 'done';
}

const RUN: Record<Platform, (c: Ctx) => Promise<Step>> = { instagram, facebook };
const UNSURE = 'Meta didn’t confirm this one, so it may have gone out. Check your Page before you try again.';

/** Works on a post this run has claimed. */
async function publishClaimed(db: SupabaseClient, post: Row): Promise<void> {
  const update = async (patch: Record<string, unknown>) => {
    const { error } = await db.from('social_posts').update({ ...patch, updated_at: iso() }).eq('id', post.id).eq('status', 'publishing');
    if (error) throw new Error(`social save ${error.code}`);
  };
  const results = post.results;
  const save = () => update({ results, claimed_at: iso() });
  let later = false;
  try {
    const left = post.platforms.filter((x) => results[x]?.state !== 'posted' && results[x]?.state !== 'failed');
    let accounts: Accounts | null = null;
    let failed: string | null = null;
    try {
      accounts = await metaAccounts();
      if (!post.rendered) {
        post.rendered = await render(db, post).catch((e) => { throw e instanceof MetaError ? e : new MetaError('One of the photos couldn’t be read. Take it off and add it again.', null, false); });
        await update({ rendered: post.rendered });
      }
    } catch (e) {
      if (!(e instanceof MetaError || e instanceof NoAnswer)) throw e;
      failed = e.message;
    }
    await Promise.all(left.map(async (x) => {
      const r = (results[x] ??= { state: 'working' });
      try {
        if (!accounts || failed) throw new MetaError(failed ?? 'Not connected', null, false);
        if (await RUN[x]({ post, urls: post.rendered!, accounts, r, save, pollUntil: Date.now() + 100_000 }) === 'later') later = true;
      } catch (e) {
        const sending = r.state === 'sending';
        if (!(e instanceof MetaError || e instanceof NoAnswer)) throw e;
        const unsure = sending && (e instanceof NoAnswer || e.unsure);
        // Instagram can be asked again; Facebook can't.
        if (unsure && x === 'instagram' && Date.now() - new Date(r.since ?? 0).getTime() < PROCESSING_MS) { later = true; return; }
        Object.assign(r, { state: 'failed', error: unsure ? UNSURE : e.message || 'Meta didn’t answer. Try again.', unsure });
      }
      await save();
    }));
    if (later) throw new Later();
  } catch (e) {
    if (!(e instanceof Later)) console.error('[social] run stopped', e instanceof Error ? e.message : 'error');
    // Let go of it: the next run carries on from what's saved.
    if (e instanceof Later) await update({ results, claimed_at: null }).catch(() => {});
    return;
  }

  const status = finalStatus(post.platforms, results);
  await update({ status, results, claimed_at: null, ...(status === 'failed' ? {} : { posted_at: post.posted_at ?? iso() }), rendered: null }).catch((e) => console.error('[social] finish', e.message));
  const temp = (post.rendered ?? []).filter((p) => p.startsWith('social/out/'));
  if (temp.length) await db.storage.from(SOCIAL_BUCKET).remove(temp);
  if (status !== 'posted') await tellFailed(post, post.platforms.filter((x) => results[x]?.state === 'failed').map((x) => `${PLATFORM_LABEL[x]}: ${results[x]!.error}`));
}

const tellFailed = (post: Pick<Row, 'id' | 'caption' | 'media'>, why: string[]) => {
  const link = `${SITE_URL}/admin/social?post=${post.id}`;
  return tellLauren('A social post didn’t go out', `“${postTitle(post)}”\n\n${why.join('\n')}\n\nOpen it: ${link}`, `Thrive: a social post didn’t go out. ${link}`);
};

/** Takes a post for this run, or null if another run has it. */
async function claim(db: SupabaseClient, id: string, from: string[], patch: Record<string, unknown> = {}, staleBefore?: string): Promise<Row | null> {
  let q = db.from('social_posts').update({ ...patch, status: 'publishing', claimed_at: iso(), updated_at: iso() }).eq('id', id).in('status', from);
  if (staleBefore) q = q.or(`claimed_at.is.null,claimed_at.lt.${staleBefore}`);
  const { data, error } = await q.select('*').maybeSingle();
  if (error) console.error('[social] claim', error.code);
  return (data as Row | null) ?? null;
}

/** "Post now" and "Try again": claims it, and returns the work to run after the reply. */
export async function startNow(db: SupabaseClient, post: SocialPost): Promise<(() => Promise<void>) | null> {
  // What's already up stays up; the rest starts over.
  const results = Object.fromEntries(Object.entries(post.results).filter(([, r]) => r?.state === 'posted'));
  const row = await claim(db, post.id, [post.status], { results, rendered: null });
  return row && (() => publishClaimed(db, row));
}

/** Everything due, and anything a run had to let go of. Called every five minutes. */
export async function publishDue(db: SupabaseClient): Promise<{ worked: number }> {
  const stop = Date.now() + 150_000;
  const stale = new Date(Date.now() - STALE_MS).toISOString();
  const [due, unfinished] = await Promise.all([
    db.from('social_posts').select('*').eq('status', 'scheduled').lte('scheduled_at', iso()).order('scheduled_at').limit(20),
    db.from('social_posts').select('*').eq('status', 'publishing').or(`claimed_at.is.null,claimed_at.lt.${stale}`).limit(20),
  ]);
  if (due.error) { console.error('[social] due', due.error.code); return { worked: 0 }; }
  let worked = 0;
  for (const p of [...(unfinished.data ?? []), ...(due.data ?? [])] as Row[]) {
    if (Date.now() > stop) break;
    if (p.status === 'scheduled') {
      const missed = Date.now() - new Date(p.scheduled_at!).getTime() > MISSED_MS;
      const why = missed ? 'Its time passed more than a day ago, so I didn’t post it late.' : postProblems(p)[0];
      if (why) {
        const { data } = await db.from('social_posts').update({ status: 'failed', results: Object.fromEntries(p.platforms.map((x) => [x, { state: 'failed', error: why }])), updated_at: iso() })
          .eq('id', p.id).eq('status', 'scheduled').select('id').maybeSingle();
        if (data) await tellFailed(p, [why]);
        continue;
      }
    }
    const row = await claim(db, p.id, [p.status], {}, p.status === 'publishing' ? stale : undefined);
    if (!row) continue;
    worked += 1;
    await publishClaimed(db, row);
  }
  return { worked };
}
