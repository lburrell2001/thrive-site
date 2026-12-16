export const runtime = 'nodejs';
export const maxDuration = 60;

// One piece of a finished file Lauren uploads into a client's Edited folder,
// passed on to OneDrive — only when the browser can't reach OneDrive itself.
// X-Upload-Url is the Graph upload session (OneDrive hosts only).

import { NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/adminAuth';
import { ContentError, putChunk } from '@/lib/clientContentRepo';

export async function PUT(req: Request) {
  const auth = await requireAdmin(req);
  if (!auth.ok) return auth.response;
  try {
    const r = await putChunk(req.headers.get('x-upload-url') ?? '', req.headers.get('x-content-range') ?? '', await req.arrayBuffer());
    return NextResponse.json({ ok: true, data: { done: r.done, item: r.item ? { id: r.item.id } : null } });
  } catch (e) {
    if (e instanceof ContentError) return NextResponse.json({ error: e.message }, { status: e.status });
    console.error('[admin content chunk]', e);
    return NextResponse.json({ error: 'Upload failed' }, { status: 500 });
  }
}
