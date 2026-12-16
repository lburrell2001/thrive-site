export const runtime = 'nodejs';

// A finished post (094): edit, send to the client to approve, mark posted, delete.

import { NextResponse } from 'next/server';
import { z } from 'zod';
import { badRequest, requireAdmin } from '@/lib/adminAuth';
import { ContentError, deletePost, editPost, markPosted, sendPost } from '@/lib/clientContentRepo';
import { postSchema } from '@/lib/clientContentSchema';

type Ctx = { params: Promise<{ id: string }> };
const schema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('edit'), post: postSchema.partial(), send: z.boolean().default(false) }),
  z.object({ action: z.literal('send') }),
  z.object({ action: z.literal('posted'), post_url: z.string().max(1000).nullable().optional() }),
]);

export async function PATCH(req: Request, { params }: Ctx) {
  const auth = await requireAdmin(req);
  if (!auth.ok) return auth.response;
  const { id } = await params;
  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!z.string().uuid().safeParse(id).success || !parsed.success) return badRequest('Bad request');
  const b = parsed.data;
  try {
    let message: string | null = null;
    if (b.action === 'edit') {
      await editPost(auth.db, id, b.post);
      if (b.send) message = await sendPost(auth.db, id);
    }
    if (b.action === 'send') message = await sendPost(auth.db, id);
    if (b.action === 'posted') await markPosted(auth.db, id, b.post_url);
    return NextResponse.json({ ok: true, data: { message } });
  } catch (e) {
    return fail(e);
  }
}

export async function DELETE(req: Request, { params }: Ctx) {
  const auth = await requireAdmin(req);
  if (!auth.ok) return auth.response;
  const { id } = await params;
  if (!z.string().uuid().safeParse(id).success) return badRequest('Bad request');
  try {
    await deletePost(auth.db, id);
    return NextResponse.json({ ok: true, data: { ok: true } });
  } catch (e) {
    return fail(e);
  }
}

function fail(e: unknown) {
  if (e instanceof ContentError) return NextResponse.json({ error: e.message }, { status: e.status });
  console.error('[admin content post]', e);
  return NextResponse.json({ error: e instanceof Error ? e.message : 'Something went wrong' }, { status: 500 });
}
