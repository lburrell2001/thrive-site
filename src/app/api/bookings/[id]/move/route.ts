export const runtime = 'nodejs';

// Lauren gives a booked call a new time. GET: the open times long enough for
// it. POST: move it; a clash comes back as 409 with `clash: true`, so the
// dialog can offer "Move it anyway".

import { NextResponse } from 'next/server';
import { badRequest, requireAdmin } from '@/lib/adminAuth';
import { BookingError, moveBooking, moveSchema, moveTimes } from '@/lib/booking';
import { resolveSiteOrigin } from '@/lib/proposalUrls';

type Ctx = { params: Promise<{ id: string }> };

function failed(e: unknown) {
  if (e instanceof BookingError) {
    return NextResponse.json({ error: e.message.replace(/^CLASH:/, ''), clash: e.message.startsWith('CLASH:') }, { status: 409 });
  }
  console.error('[booking move]', e);
  return NextResponse.json({ error: 'Could not move the call' }, { status: 500 });
}

export async function GET(req: Request, { params }: Ctx) {
  const auth = await requireAdmin(req);
  if (!auth.ok) return auth.response;
  try {
    return NextResponse.json({ ok: true, data: await moveTimes(auth.db, { id: (await params).id }, 'admin') }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (e) { return failed(e); }
}

export async function POST(req: Request, { params }: Ctx) {
  const auth = await requireAdmin(req);
  if (!auth.ok) return auth.response;
  const parsed = moveSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return badRequest('Pick a new time');
  try {
    return NextResponse.json({ ok: true, data: await moveBooking(auth.db, { id: (await params).id }, parsed.data, 'admin', resolveSiteOrigin(req)) });
  } catch (e) { return failed(e); }
}
