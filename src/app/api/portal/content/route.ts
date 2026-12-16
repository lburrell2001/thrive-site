export const runtime = 'nodejs';

// Client content (094) for the signed-in client: GET their uploads and posts;
// POST start (opens a OneDrive upload session per file), complete / fail (one
// file), done (the batch is in: tell Lauren), respond (approve or ask for
// changes to a post).

import { NextResponse } from 'next/server';
import { z } from 'zod';
import { requirePortalClient } from '@/lib/portalAuth';
import { allow } from '@/lib/rateLimit';
import {
  ContentError, clientContent, clientHasContent, postsWaiting, completeUpload, failUpload, finishBatch, respondToPost, startUploads,
} from '@/lib/clientContentRepo';

const json = (body: unknown, status = 200) => NextResponse.json(body, { status });

export async function GET(req: Request) {
  const auth = await requirePortalClient(req);
  if (!auth.ok) return auth.response;
  try {
    // The dashboard: posts waiting on them, without the OneDrive previews.
    if (new URL(req.url).searchParams.get('check')) {
      const [show, waiting] = await Promise.all([clientHasContent(auth.db, auth.user.id), postsWaiting(auth.db, auth.user.id)]);
      return json({ ok: true, show, waiting });
    }
    return json({ ok: true, ...(await clientContent(auth.db, auth.user.id)) });
  } catch (e) {
    return fail(e);
  }
}

const file = z.object({ name: z.string().min(1).max(300), size: z.number().int().positive(), type: z.string().max(200) });
const schema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('start'),
    note: z.string().max(3000).nullable().optional(),
    project_id: z.string().uuid().nullable().optional(),
    files: z.array(file).min(1).max(30),
  }),
  z.object({ action: z.literal('complete'), id: z.string().uuid(), item_id: z.string().min(1).max(200) }),
  z.object({ action: z.literal('fail'), id: z.string().uuid() }),
  z.object({ action: z.literal('done'), batch_id: z.string().uuid() }),
  z.object({ action: z.literal('respond'), post_id: z.string().uuid(), answer: z.enum(['approve', 'changes']), note: z.string().max(3000).nullable().optional() }),
]);

export async function POST(req: Request) {
  const auth = await requirePortalClient(req);
  if (!auth.ok) return auth.response;
  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return json({ error: 'Bad request' }, 400);
  const { db, user } = auth;
  const b = parsed.data;
  try {
    switch (b.action) {
      case 'start':
        if (!(await allow(db, req, 'content_start', 40, 60 * 60_000))) return json({ error: 'That’s a lot of uploads at once. Try again in a little while.' }, 429);
        return json({ ok: true, ...(await startUploads(db, user.id, b)) });
      case 'complete':
        await completeUpload(db, user.id, b.id, b.item_id);
        return json({ ok: true });
      case 'fail':
        await failUpload(db, user.id, b.id);
        return json({ ok: true });
      case 'done':
        await finishBatch(db, user.id, b.batch_id);
        return json({ ok: true });
      case 'respond':
        await respondToPost(db, user.id, b.post_id, b.answer, b.note);
        return json({ ok: true });
    }
  } catch (e) {
    return fail(e);
  }
}

function fail(e: unknown) {
  if (e instanceof ContentError) return json({ error: e.message }, e.status);
  console.error('[portal content]', e);
  return json({ error: e instanceof Error ? e.message : 'Something went wrong' }, 500);
}
