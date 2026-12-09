export const runtime = 'nodejs';

import { NextResponse } from 'next/server';
import { badRequest, requireAdmin } from '@/lib/adminAuth';
import { fitBlock } from '@/lib/fitGate';
import { resolveSiteOrigin } from '@/lib/proposalUrls';
import { ProspectError, sendProspect, sendSchema } from '@/lib/prospects';

/** Send one prospect email (or a test of it to Lauren). */
export async function POST(req: Request) {
  const auth = await requireAdmin(req);
  if (!auth.ok) return auth.response;
  const parsed = sendSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return badRequest(parsed.error.issues[0]?.message ?? 'Invalid request');
  // A new prospect is scored before they're reached out to; leads can always be answered.
  const contactId = parsed.data.contact_id;
  if (!parsed.data.test && contactId) {
    const { data: to } = await auth.db.from('crm_contacts').select('prospect_status').eq('id', contactId).maybeSingle();
    const blocked = to?.prospect_status === 'prospect' ? await fitBlock(auth.db, [contactId], 'advance') : null;
    if (blocked) return blocked;
  }
  try {
    const data = await sendProspect(auth.db, parsed.data, resolveSiteOrigin(req));
    return NextResponse.json({ ok: true, data });
  } catch (error) {
    if (error instanceof ProspectError) return badRequest(error.message);
    throw error;
  }
}
