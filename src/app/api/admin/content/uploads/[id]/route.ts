export const runtime = 'nodejs';

// Mark a client's clip New / Using / Used / Skipped, star it, or note it (094).

import { NextResponse } from 'next/server';
import { z } from 'zod';
import { badRequest, requireAdmin } from '@/lib/adminAuth';
import { ContentError, updateUpload } from '@/lib/clientContentRepo';

type Ctx = { params: Promise<{ id: string }> };
const schema = z.object({
  status: z.enum(['new', 'using', 'used', 'skipped']).optional(),
  favorite: z.boolean().optional(),
  admin_note: z.string().max(2000).nullable().optional(),
});

export async function PATCH(req: Request, { params }: Ctx) {
  const auth = await requireAdmin(req);
  if (!auth.ok) return auth.response;
  const { id } = await params;
  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!z.string().uuid().safeParse(id).success || !parsed.success) return badRequest('Bad request');
  try {
    await updateUpload(auth.db, id, parsed.data);
    return NextResponse.json({ ok: true, data: { ok: true } });
  } catch (e) {
    if (e instanceof ContentError) return NextResponse.json({ error: e.message }, { status: e.status });
    return NextResponse.json({ error: 'Could not save' }, { status: 500 });
  }
}
