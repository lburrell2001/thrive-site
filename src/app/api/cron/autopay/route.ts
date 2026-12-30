export const runtime = 'nodejs';
export const maxDuration = 300;

// Charges the automatic payments that are due (104). Vercel Cron, every 15
// minutes, with Authorization: Bearer ${CRON_SECRET}. See vercel.json.

import { NextResponse } from 'next/server';
import { serviceClient } from '@/lib/adminAuth';
import { runAutopay } from '@/lib/autopayRepo';
import { cronAuthorized } from '@/lib/safeEquals';

export async function GET(req: Request) {
  if (!cronAuthorized(req)) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  return NextResponse.json(await runAutopay(serviceClient()));
}
