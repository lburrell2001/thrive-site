export const runtime = 'nodejs';
export const maxDuration = 60;

// One piece of a client's upload, passed on to OneDrive by the server — only
// used when their browser can't send it to OneDrive directly. The body is the
// raw bytes (under Vercel's 4.5 MB limit); X-Content-Range says where it goes.

import { NextResponse } from 'next/server';
import { z } from 'zod';
import { requirePortalClient } from '@/lib/portalAuth';
import { ContentError, proxyClientChunk } from '@/lib/clientContentRepo';

type Ctx = { params: Promise<{ id: string }> };

export async function PUT(req: Request, { params }: Ctx) {
  const auth = await requirePortalClient(req);
  if (!auth.ok) return auth.response;
  const { id } = await params;
  const range = req.headers.get('x-content-range') ?? '';
  if (!z.string().uuid().safeParse(id).success) return NextResponse.json({ error: 'Bad request' }, { status: 400 });
  try {
    const r = await proxyClientChunk(auth.db, auth.user.id, id, range, await req.arrayBuffer());
    return NextResponse.json({ ok: true, ...r });
  } catch (e) {
    if (e instanceof ContentError) return NextResponse.json({ error: e.message }, { status: e.status });
    console.error('[portal content chunk]', e);
    return NextResponse.json({ error: 'Upload failed' }, { status: 500 });
  }
}
