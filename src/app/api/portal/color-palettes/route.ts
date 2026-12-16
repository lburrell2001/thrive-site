export const runtime = 'nodejs';

// The signed-in client's color palettes (088).

import { NextResponse } from 'next/server';
import { requirePortalClient } from '@/lib/portalAuth';
import { myPalettes } from '@/lib/colorPaletteRepo';

export async function GET(req: Request) {
  const auth = await requirePortalClient(req);
  if (!auth.ok) return auth.response;
  try {
    return NextResponse.json({ palettes: await myPalettes(auth.db, auth.user.id) }, { headers: { 'Cache-Control': 'no-store' } });
  } catch {
    return NextResponse.json({ error: 'Could not load your palettes' }, { status: 500 });
  }
}
