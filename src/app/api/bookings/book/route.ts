export const runtime = 'nodejs';

// Lauren books a call with someone in the CRM (bookForContact). A clash comes
// back as 409 with `clash: true`, so the dialog can offer "Book anyway".

import { NextResponse } from 'next/server';
import { badRequest, requireAdmin } from '@/lib/adminAuth';
import { BookingError, adminBookSchema, bookForContact } from '@/lib/booking';
import { resolveSiteOrigin } from '@/lib/proposalUrls';

export async function POST(req: Request) {
  const auth = await requireAdmin(req);
  if (!auth.ok) return auth.response;
  const parsed = adminBookSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return badRequest(parsed.error.issues[0]?.message ?? 'Check the booking');
  try {
    const result = await bookForContact(auth.db, parsed.data, resolveSiteOrigin(req));
    return NextResponse.json({ ok: true, data: result });
  } catch (error) {
    if (error instanceof BookingError) {
      const clash = error.message.startsWith('CLASH:');
      return NextResponse.json({ error: error.message.replace(/^CLASH:/, ''), clash }, { status: clash ? 409 : 400 });
    }
    console.error('Admin booking failed:', error);
    return NextResponse.json({ error: 'Could not book the call' }, { status: 500 });
  }
}
