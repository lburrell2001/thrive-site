export const runtime = 'nodejs';

// Client content (094): every client who sends content or has a social
// project, with what's new and what's waiting. ?waiting=1 for Home.

import { NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/adminAuth';
import { contentOverview, contentWaiting } from '@/lib/clientContentRepo';

export async function GET(req: Request) {
  const auth = await requireAdmin(req);
  if (!auth.ok) return auth.response;
  try {
    if (new URL(req.url).searchParams.get('waiting')) return NextResponse.json({ ok: true, data: { clients: await contentWaiting(auth.db) } });
    return NextResponse.json({ ok: true, data: await contentOverview(auth.db) });
  } catch (e) {
    console.error('[admin content]', e);
    return NextResponse.json({ error: e instanceof Error ? e.message : 'Could not load content' }, { status: 500 });
  }
}
