export const runtime = 'nodejs';

// One color palette (088): send a new version, accept theirs, reopen, rename or
// file under a project, delete.

import { NextResponse } from 'next/server';
import { z } from 'zod';
import { badRequest, requireAdmin } from '@/lib/adminAuth';
import { PaletteError, deletePalette, updatePalette } from '@/lib/colorPaletteRepo';
import { MAX_SWATCHES } from '@/lib/colorPalettes';
import { swatchSchema } from '@/lib/colorPaletteSchema';

type Ctx = { params: Promise<{ id: string }> };
const uuid = z.string().uuid();

const schema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('revise'), colors: z.array(swatchSchema).min(1).max(MAX_SWATCHES), note: z.string().trim().max(2000).nullable().optional(), notify: z.boolean().optional() }),
  z.object({ action: z.literal('accept'), notify: z.boolean().optional() }),
  z.object({ action: z.literal('reopen'), notify: z.boolean().optional() }),
  z.object({ action: z.literal('edit'), title: z.string().trim().min(1).max(160).optional(), projectId: z.string().uuid().nullable().optional() }),
]);

export async function PATCH(req: Request, { params }: Ctx) {
  const auth = await requireAdmin(req);
  if (!auth.ok) return auth.response;
  const { id } = await params;
  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!uuid.safeParse(id).success || !parsed.success) return badRequest('Bad request');
  try {
    return NextResponse.json({ ok: true, data: await updatePalette(auth.db, id, parsed.data) });
  } catch (e) {
    return fail(e);
  }
}

export async function DELETE(req: Request, { params }: Ctx) {
  const auth = await requireAdmin(req);
  if (!auth.ok) return auth.response;
  const { id } = await params;
  if (!uuid.safeParse(id).success) return badRequest('Bad request');
  try {
    await deletePalette(auth.db, id);
    return NextResponse.json({ ok: true, data: {} });
  } catch (e) {
    return fail(e);
  }
}

function fail(e: unknown) {
  if (e instanceof PaletteError) return badRequest(e.message, e.status);
  return badRequest(e instanceof Error ? e.message : 'Something went wrong', 500);
}
