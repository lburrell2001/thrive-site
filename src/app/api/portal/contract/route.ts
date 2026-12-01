export const runtime = 'nodejs';

// The link to the agreement an invoice of theirs is waiting on (migration 078),
// for the "Sign your agreement" banner on the portal's Invoices page.

import { NextResponse } from 'next/server';
import { requirePortalClient } from '@/lib/portalAuth';
import { pendingSignUrlForPortal } from '@/lib/contractRepo';

export async function GET(req: Request) {
  const auth = await requirePortalClient(req);
  if (!auth.ok) return auth.response;
  const url = await pendingSignUrlForPortal(auth.db, auth.user.id).catch(() => null);
  return NextResponse.json({ url });
}
