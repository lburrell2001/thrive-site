export const runtime = 'nodejs';

// Color palettes (088): a client's list (?client=<portal id>), everything not
// final (no query, for Home), and asking for one / sending one for approval.

import { NextResponse } from 'next/server';
import { z } from 'zod';
import { badRequest, requireAdmin } from '@/lib/adminAuth';
import { PaletteError, clientPalettes, createPalette, waitingPalettes } from '@/lib/colorPaletteRepo';
import { MAX_SWATCHES } from '@/lib/colorPalettes';
import { swatchSchema } from '@/lib/colorPaletteSchema';

export async function GET(req: Request) {
  const auth = await requireAdmin(req);
  if (!auth.ok) return auth.response;
  const client = new URL(req.url).searchParams.get('client');
  try {
    if (client) {
      if (!z.string().uuid().safeParse(client).success) return badRequest('Bad client');
      return NextResponse.json({ ok: true, data: { palettes: await clientPalettes(auth.db, client) } });
    }
    return NextResponse.json({ ok: true, data: { palettes: await waitingPalettes(auth.db) } });
  } catch (e) {
    return fail(e);
  }
}

const schema = z.object({
  clientId: z.string().uuid(),
  projectId: z.string({ message: 'Pick the project this is for.' }).uuid({ message: 'Pick the project this is for.' }),
  kind: z.enum(['request', 'proposal']),
  title: z.string().trim().min(1).max(160),
  note: z.string().trim().max(2000).nullable().default(null),
  colors: z.array(swatchSchema).max(MAX_SWATCHES).default([]),
  notify: z.boolean().default(true),
});

export async function POST(req: Request) {
  const auth = await requireAdmin(req);
  if (!auth.ok) return auth.response;
  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return badRequest('Give it a name (and colors, to send one for approval)');
  try {
    return NextResponse.json({ ok: true, data: await createPalette(auth.db, parsed.data) });
  } catch (e) {
    return fail(e);
  }
}

function fail(e: unknown) {
  if (e instanceof PaletteError) return badRequest(e.message, e.status);
  return badRequest(e instanceof Error ? e.message : 'Something went wrong', 500);
}
