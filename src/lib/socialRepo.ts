// Writing and scheduling Thrive's social posts (102). Server only; publishing
// is in socialPublish.ts.

import 'server-only';
import sharp from 'sharp';
import type { SupabaseClient } from '@supabase/supabase-js';
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { requireAdmin } from './adminAuth';
import { collageLibrary } from './homeCollage';
import { metaConnection } from './metaGraph';
import { scheduleProblem } from './scheduleTime';
import { SITE_URL } from './seo';
import { IMAGE_MAX, MAX_MEDIA, MEDIA_PATH, UPLOAD_TYPES, VIDEO_MAX, editable, mediaType, postProblems, type SocialMedia, type SocialPost } from './socialPosts';
import { SOCIAL_BUCKET, startNow } from './socialPublish';
import { caseImageUrl } from './storage';

export class SocialError extends Error {
  constructor(message: string, readonly status = 400) { super(message); }
}

function check(error: { code?: string } | null, what: string) {
  if (!error) return;
  if (error.code === '42P01' || error.code === 'PGRST205') throw new SocialError('Run migration 102_social_posts.sql in Supabase to turn this on.', 503);
  console.error('[social]', what, error.code);
  throw new SocialError(`${what} didn’t work. Please try again.`, 500);
}

export async function socialRoute(req: Request, run: (db: SupabaseClient) => Promise<unknown>): Promise<NextResponse> {
  const auth = await requireAdmin(req);
  if (!auth.ok) return auth.response;
  try {
    return NextResponse.json({ ok: true, data: (await run(auth.db)) ?? null });
  } catch (e) {
    if (e instanceof SocialError) return NextResponse.json({ error: e.message }, { status: e.status });
    if (e instanceof z.ZodError) return NextResponse.json({ error: e.issues[0]?.message ?? 'Check the post and try again.' }, { status: 400 });
    console.error('[social]', e);
    return NextResponse.json({ error: 'Something went wrong. Please try again.' }, { status: 500 });
  }
}

const mediaSchema = z.object({
  path: z.string().regex(MEDIA_PATH, 'Add that file again'),
  type: z.enum(['image', 'video']),
  width: z.number().positive().max(100_000), height: z.number().positive().max(100_000),
  duration: z.number().nonnegative().max(100_000).nullish(),
  alt: z.string().trim().max(1000, 'Photo descriptions can be up to 1,000 characters').optional(),
}).refine((m) => m.type === mediaType(m.path), 'Add that file again');

export const postSchema = z.object({
  caption: z.string().max(5000, 'The caption is too long').transform((v) => v.trim()),
  platforms: z.array(z.enum(['instagram', 'facebook'])).max(2).transform((v) => [...new Set(v)]),
  shape: z.enum(['original', 'portrait', 'square', 'landscape']),
  media: z.array(mediaSchema).max(MAX_MEDIA, `Use up to ${MAX_MEDIA} photos`),
});

const COLS = 'id, caption, platforms, shape, media, status, scheduled_at, posted_at, results, created_at';

export async function listPosts(db: SupabaseClient) {
  const [{ data, error }, connection] = await Promise.all([
    db.from('social_posts').select(COLS).order('created_at', { ascending: false }).limit(1000),
    metaConnection(),
  ]);
  check(error, 'Loading your posts');
  return { posts: (data ?? []) as SocialPost[], connection };
}

async function getPost(db: SupabaseClient, id: string): Promise<SocialPost> {
  if (!z.string().uuid().safeParse(id).success) throw new SocialError('Not found', 404);
  const { data, error } = await db.from('social_posts').select(COLS).eq('id', id).maybeSingle();
  check(error, 'Loading the post');
  if (!data) throw new SocialError('That post isn’t here any more.', 404);
  return data as SocialPost;
}

type Input = z.output<typeof postSchema>;
const MOVED = 'This post is already going out. Reload to see it.';

export async function createPost(db: SupabaseClient, input: Input): Promise<SocialPost> {
  const { data, error } = await db.from('social_posts').insert(input).select(COLS).single();
  check(error, 'Saving the post');
  return data as SocialPost;
}

export async function savePost(db: SupabaseClient, id: string, input: Input): Promise<SocialPost> {
  const post = await getPost(db, id);
  if (!editable(post.status)) throw new SocialError(MOVED, 409);
  if (post.status === 'scheduled') {
    const [problem] = postProblems(input);
    if (problem) throw new SocialError(`${problem} It’s scheduled, so fix this or unschedule it first.`);
  }
  const { data, error } = await db.from('social_posts').update({ ...input, updated_at: new Date().toISOString() })
    .eq('id', id).eq('status', post.status).select(COLS).maybeSingle();
  check(error, 'Saving the post');
  if (!data) throw new SocialError(MOVED, 409);
  return data as SocialPost;
}

async function assertReady(post: SocialPost) {
  const [problem] = postProblems(post);
  if (problem) throw new SocialError(problem);
  const c = await metaConnection();
  if (!c.page) throw new SocialError(c.problem ?? 'Connect Instagram and Facebook first. The steps are on the Social posts page.');
  if (post.platforms.includes('instagram') && !c.instagram) throw new SocialError('No Instagram account is linked to your Facebook Page yet.');
}

async function setStatus(db: SupabaseClient, post: SocialPost, patch: Record<string, unknown>) {
  const { data, error } = await db.from('social_posts').update({ ...patch, updated_at: new Date().toISOString() }).eq('id', post.id).eq('status', post.status).select('id').maybeSingle();
  check(error, 'Saving the post');
  if (!data) throw new SocialError(MOVED, 409);
}

export async function schedulePost(db: SupabaseClient, id: string, at: string) {
  const post = await getPost(db, id);
  if (!editable(post.status)) throw new SocialError(MOVED, 409);
  const when = new Date(at);
  const problem = scheduleProblem(when);
  if (problem) throw new SocialError(problem);
  await assertReady(post);
  await setStatus(db, post, { status: 'scheduled', scheduled_at: when.toISOString(), results: {} });
}

export async function unschedulePost(db: SupabaseClient, id: string) {
  const post = await getPost(db, id);
  if (post.status !== 'scheduled') throw new SocialError(MOVED, 409);
  await setStatus(db, post, { status: 'draft', scheduled_at: null });
}

/** Post now, or try the platforms that failed again. Returns the work to run after the reply. */
export async function postNow(db: SupabaseClient, id: string) {
  const post = await getPost(db, id);
  if (!editable(post.status) && post.status !== 'partial') throw new SocialError(MOVED, 409);
  await assertReady(post);
  const work = await startNow(db, post);
  if (!work) throw new SocialError(MOVED, 409);
  return work;
}

export async function duplicatePost(db: SupabaseClient, id: string) {
  const { caption, platforms, shape, media } = await getPost(db, id);
  return createPost(db, { caption, platforms, shape, media });
}

/** Removes it from here (never from Instagram or Facebook), with files no other post uses. */
export async function deletePost(db: SupabaseClient, id: string) {
  const post = await getPost(db, id);
  if (post.status === 'publishing') throw new SocialError(MOVED, 409);
  const { data, error } = await db.from('social_posts').delete().eq('id', id).eq('status', post.status).select('id').maybeSingle();
  check(error, 'Deleting the post');
  if (!data) throw new SocialError(MOVED, 409);
  for (const m of post.media) {
    const used = await db.from('social_posts').select('id').contains('media', JSON.stringify([{ path: m.path }])).limit(1);
    if (!used.error && !used.data?.length) await db.storage.from(SOCIAL_BUCKET).remove([m.path]);
  }
}

// ------------------------------------------------------------ photos and videos

/** A one-time link the browser uploads to, straight into storage. */
export async function startUpload(db: SupabaseClient, file: { type: string; size: number }) {
  const ext = UPLOAD_TYPES[file.type];
  if (!ext) throw new SocialError('Use a JPG, PNG or WebP photo, or an MP4 or MOV video.');
  const video = file.type.startsWith('video/');
  if (file.size > (video ? VIDEO_MAX : IMAGE_MAX)) throw new SocialError(video ? 'Videos can be up to 300 MB.' : 'Photos can be up to 25 MB.');
  const path = `social/${crypto.randomUUID()}.${ext}`;
  const { data, error } = await db.storage.from(SOCIAL_BUCKET).createSignedUploadUrl(path);
  if (error || !data) throw new SocialError('Couldn’t start the upload. Please try again.', 500);
  return { signedUrl: data.signedUrl, path };
}

/** A photo's real size, the way it's seen (phones store some on their side). */
async function measure(bytes: Buffer): Promise<{ width: number; height: number }> {
  const m = await sharp(bytes).metadata().catch(() => null);
  if (!m?.width || !m.height) throw new SocialError('That photo couldn’t be read. Try saving it as a JPG.');
  return (m.orientation ?? 1) >= 5 ? { width: m.height, height: m.width } : { width: m.width, height: m.height };
}

export async function attachPhoto(db: SupabaseClient, path: string): Promise<SocialMedia> {
  if (!MEDIA_PATH.test(path) || mediaType(path) !== 'image') throw new SocialError('Add that file again.');
  const { data, error } = await db.storage.from(SOCIAL_BUCKET).download(path);
  if (error || !data) throw new SocialError('The upload didn’t finish. Please try again.');
  return { path, type: 'image', ...(await measure(Buffer.from(await data.arrayBuffer()))), alt: '' };
}

/** A copy of a portfolio photo, with its description. */
export async function fromPortfolio(db: SupabaseClient, src: string, origin: string): Promise<SocialMedia> {
  const photo = collageLibrary().flatMap((p) => p.images).find((im) => im.src === src);
  if (!photo) throw new SocialError('That photo isn’t in the portfolio any more.', 404);
  // public/ files aren't inside the function on Vercel: fetched over HTTP.
  const res = await fetch(new URL(caseImageUrl(src, 2000), process.env.NODE_ENV === 'production' ? SITE_URL : origin), { cache: 'no-store' }).catch(() => null);
  if (!res?.ok) throw new SocialError('Couldn’t copy that photo. Please try again.', 502);
  const jpeg = await sharp(Buffer.from(await res.arrayBuffer())).rotate().flatten({ background: '#ffffff' }).jpeg({ quality: 92 }).toBuffer();
  const path = `social/${crypto.randomUUID()}.jpg`;
  const { error } = await db.storage.from(SOCIAL_BUCKET).upload(path, jpeg, { contentType: 'image/jpeg' });
  if (error) throw new SocialError('Couldn’t copy that photo. Please try again.', 500);
  return { path, type: 'image', ...(await measure(jpeg)), alt: photo.alt.slice(0, 1000) };
}
