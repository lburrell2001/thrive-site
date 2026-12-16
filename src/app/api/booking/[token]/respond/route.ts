export const runtime = 'nodejs';

// The client answers Lauren's call request from the link in their email
// (/book/<token>): accept, or suggest one of the open booking times.

import { NextResponse } from 'next/server';
import { serviceClient } from '@/lib/adminAuth';
import { BookingError, respondSchema, respondToBooking } from '@/lib/booking';
import { resolveSiteOrigin } from '@/lib/proposalUrls';
import { allow } from '@/lib/rateLimit';

type Ctx = { params: Promise<{ token: string }> };

export async function POST(req: Request, { params }: Ctx) {
  const { token } = await params;
  if (!/^[A-Za-z0-9_-]{20,64}$/.test(token)) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  const parsed = respondSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: 'Pick accept, or a new time' }, { status: 400 });
  const db = serviceClient();
  if (!(await allow(db, req, 'booking_respond', 10, 60 * 60_000))) return NextResponse.json({ error: 'Too many tries. Please wait a bit.' }, { status: 429 });
  try {
    await respondToBooking(db, { token }, parsed.data, 'client', resolveSiteOrigin(req));
    return NextResponse.json({ ok: true });
  } catch (e) {
    if (e instanceof BookingError) return NextResponse.json({ error: e.message.replace(/^CLASH:/, '') }, { status: 409 });
    console.error('[booking respond]', e);
    return NextResponse.json({ error: 'Something went wrong. Please try again.' }, { status: 500 });
  }
}
