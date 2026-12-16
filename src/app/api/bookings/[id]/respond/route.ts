export const runtime = 'nodejs';

// Lauren answers a client's call request: approve (Teams meeting, invite to
// them) or decline with another time, which goes to them as a new request.

import { NextResponse } from 'next/server';
import { badRequest, requireAdmin } from '@/lib/adminAuth';
import { BookingError, respondSchema, respondToBooking } from '@/lib/booking';
import { resolveSiteOrigin } from '@/lib/proposalUrls';

type Ctx = { params: Promise<{ id: string }> };

export async function POST(req: Request, { params }: Ctx) {
  const auth = await requireAdmin(req);
  if (!auth.ok) return auth.response;
  const { id } = await params;
  const parsed = respondSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return badRequest('Pick approve, or a new time');
  try {
    await respondToBooking(auth.db, { id }, parsed.data, 'admin', resolveSiteOrigin(req));
    return NextResponse.json({ ok: true, data: { done: true } });
  } catch (e) {
    if (e instanceof BookingError) return NextResponse.json({ error: e.message.replace(/^CLASH:/, '') }, { status: 409 });
    console.error('[booking respond]', e);
    return NextResponse.json({ error: 'Could not answer the request' }, { status: 500 });
  }
}
