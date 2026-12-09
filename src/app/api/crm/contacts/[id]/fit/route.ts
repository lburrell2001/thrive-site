export const runtime = 'nodejs';

import { NextResponse } from 'next/server';
import { badRequest, requireAdmin } from '@/lib/adminAuth';
import { fitReady } from '@/lib/fitGate';
import { fitSchema } from '@/lib/fitScore';

type Ctx = { params: Promise<{ id: string }> };

/** Save someone's fit score. */
export async function PUT(req: Request, { params }: Ctx) {
  const auth = await requireAdmin(req);
  if (!auth.ok) return auth.response;
  const { id } = await params;
  const parsed = fitSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return badRequest('Answer all six questions');
  if (!(await fitReady(auth.db))) return badRequest('Run migration 085 in Supabase to save fit scores.');
  const { data, error } = await auth.db.from('crm_contacts')
    .update({ fit: parsed.data, fit_scored_at: new Date().toISOString() })
    .eq('id', id).select('*').maybeSingle();
  if (error) return badRequest(error.message);
  if (!data) return badRequest('Contact not found', 404);
  return NextResponse.json({ ok: true, data });
}
