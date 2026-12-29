export const runtime = 'nodejs';

// The client moves their booked call from its private link (/book/<token>).
// GET: the open times long enough for it. POST: one of them; it's changed
// right away and Lauren is told.

import { NextResponse } from 'next/server';
import { serviceClient } from '@/lib/adminAuth';
import { BookingError, moveBooking, moveSchema, moveTimes } from '@/lib/booking';
import { resolveSiteOrigin } from '@/lib/proposalUrls';
import { allow } from '@/lib/rateLimit';

type Ctx = { params: Promise<{ token: string }> };
const TOKEN = /^[A-Za-z0-9_-]{20,64}$/;

function failed(e: unknown) {
  if (e instanceof BookingError) return NextResponse.json({ error: e.message }, { status: 409 });
  console.error('[booking move]', e);
  return NextResponse.json({ error: 'Something went wrong. Please try again.' }, { status: 500 });
}

export async function GET(_req: Request, { params }: Ctx) {
  const { token } = await params;
  if (!TOKEN.test(token)) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  try {
    return NextResponse.json({ ok: true, data: await moveTimes(serviceClient(), { token }, 'client') }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (e) { return failed(e); }
}

export async function POST(req: Request, { params }: Ctx) {
  const { token } = await params;
  if (!TOKEN.test(token)) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  const parsed = moveSchema.pick({ starts_at: true, note: true }).safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: 'Pick a new time' }, { status: 400 });
  const db = serviceClient();
  if (!(await allow(db, req, 'booking_move', 10, 60 * 60_000))) return NextResponse.json({ error: 'Too many changes. Please wait a bit.' }, { status: 429 });
  try {
    await moveBooking(db, { token }, parsed.data, 'client', resolveSiteOrigin(req));
    return NextResponse.json({ ok: true });
  } catch (e) { return failed(e); }
}
