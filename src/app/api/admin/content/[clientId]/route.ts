export const runtime = 'nodejs';

// One client's content (094): GET uploads (with thumbnails and play links),
// posts and the files in their Edited folder. POST: setup_folder, upload_url
// (a finished file into a post's folder, else Edited), start_edit (a post with
// its own folder and the clips moved in), create_post (optionally sent at once).

import { NextResponse } from 'next/server';
import { z } from 'zod';
import { badRequest, requireAdmin } from '@/lib/adminAuth';
import { postSchema } from '@/lib/clientContentSchema';
import { ContentError, adminUploadSession, contentForClient, createPost, setUpFolder, startEdit } from '@/lib/clientContentRepo';

type Ctx = { params: Promise<{ clientId: string }> };

export async function GET(req: Request, { params }: Ctx) {
  const auth = await requireAdmin(req);
  if (!auth.ok) return auth.response;
  const { clientId } = await params;
  if (!z.string().uuid().safeParse(clientId).success) return badRequest('Bad client');
  try {
    return NextResponse.json({ ok: true, data: await contentForClient(auth.db, clientId) });
  } catch (e) {
    return fail(e);
  }
}

const schema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('setup_folder') }),
  z.object({ action: z.literal('upload_url'), post_id: z.string().uuid().nullable().optional(), file: z.object({ name: z.string().min(1).max(300), size: z.number().int().positive(), type: z.string().max(200) }) }),
  z.object({ action: z.literal('start_edit'), title: z.string().trim().min(1).max(160), source_ids: z.array(z.string().uuid()).max(100), project_id: z.string().uuid().nullable().optional() }),
  z.object({ action: z.literal('create_post'), post: postSchema, send: z.boolean().default(false) }),
]);

export async function POST(req: Request, { params }: Ctx) {
  const auth = await requireAdmin(req);
  if (!auth.ok) return auth.response;
  const { clientId } = await params;
  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!z.string().uuid().safeParse(clientId).success || !parsed.success) return badRequest('Bad request');
  const b = parsed.data;
  try {
    switch (b.action) {
      case 'setup_folder':
        return NextResponse.json({ ok: true, data: await setUpFolder(auth.db, clientId) });
      case 'upload_url':
        return NextResponse.json({ ok: true, data: await adminUploadSession(auth.db, clientId, b.file, b.post_id) });
      case 'start_edit':
        return NextResponse.json({ ok: true, data: await startEdit(auth.db, clientId, b) });
      case 'create_post':
        return NextResponse.json({ ok: true, data: await createPost(auth.db, clientId, b.post, b.send) });
    }
  } catch (e) {
    return fail(e);
  }
}

function fail(e: unknown) {
  if (e instanceof ContentError) return NextResponse.json({ error: e.message }, { status: e.status });
  console.error('[admin content client]', e);
  return NextResponse.json({ error: e instanceof Error ? e.message : 'Something went wrong' }, { status: 500 });
}
