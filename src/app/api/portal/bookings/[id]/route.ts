export const runtime = 'nodejs';

// The client answers Lauren's call request from their portal (/portal/calls).

import { NextResponse } from 'next/server';
import { requirePortalClient } from '@/lib/portalAuth';
import { BookingError, respondSchema, respondToBooking } from '@/lib/booking';
import { resolveSiteOrigin } from '@/lib/proposalUrls';

type Ctx = { params: Promise<{ id: string }> };

export async function POST(req: Request, { params }: Ctx) {
  const auth = await requirePortalClient(req);
  if (!auth.ok) return auth.response;
  const { id } = await params;
  const parsed = respondSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: 'Pick accept, or a new time.' }, { status: 400 });
  const { data: contact } = await auth.db.from('crm_contacts').select('id').eq('portal_client_id', auth.user.id).order('created_at').limit(1).maybeSingle();
  if (!contact) return NextResponse.json({ error: 'That call request was not found.' }, { status: 404 });
  try {
    await respondToBooking(auth.db, { id }, parsed.data, 'client', resolveSiteOrigin(req), contact.id);
    return NextResponse.json({ ok: true });
  } catch (e) {
    if (e instanceof BookingError) return NextResponse.json({ error: e.message.replace(/^CLASH:/, '') }, { status: 409 });
    console.error('[portal booking respond]', e);
    return NextResponse.json({ error: 'Something went wrong. Please try again.' }, { status: 500 });
  }
}
