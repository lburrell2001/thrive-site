export const runtime = 'nodejs';

// The client answers a color palette (088): approve Lauren's, decline it with
// a reason, or send their own (made from hers or from scratch).

import { NextResponse } from 'next/server';
import { z } from 'zod';
import { requirePortalClient } from '@/lib/portalAuth';
import { PaletteError, respondToPalette } from '@/lib/colorPaletteRepo';
import { MAX_SWATCHES } from '@/lib/colorPalettes';
import { swatchSchema as swatch } from '@/lib/colorPaletteSchema';

type Ctx = { params: Promise<{ id: string }> };
const uuid = z.string().uuid();

const schema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('approve') }),
  z.object({ action: z.literal('decline'), reason: z.string().trim().min(1).max(2000) }),
  z.object({ action: z.literal('submit'), colors: z.array(swatch).min(1).max(MAX_SWATCHES), note: z.string().trim().max(2000).nullable().optional() }),
]);

export async function POST(req: Request, { params }: Ctx) {
  const auth = await requirePortalClient(req);
  if (!auth.ok) return auth.response;
  const { id } = await params;
  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!uuid.safeParse(id).success || !parsed.success) return NextResponse.json({ error: 'Bad request' }, { status: 400 });
  try {
    await respondToPalette(auth.db, auth.user.id, id, parsed.data);
    return NextResponse.json({ ok: true });
  } catch (e) {
    if (e instanceof PaletteError) return NextResponse.json({ error: e.message }, { status: e.status });
    console.error('[portal color palette]', e);
    return NextResponse.json({ error: 'Something went wrong. Try again.' }, { status: 500 });
  }
}
