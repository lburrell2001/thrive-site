export const runtime = 'nodejs';
export const maxDuration = 300;

// Publishes due social posts (102). Vercel Cron, every five minutes, with
// Authorization: Bearer ${CRON_SECRET}. See vercel.json.

import { NextResponse } from 'next/server';
import { serviceClient } from '@/lib/adminAuth';
import { cronAuthorized } from '@/lib/safeEquals';
import { publishDue } from '@/lib/socialPublish';

export async function GET(req: Request) {
  if (!cronAuthorized(req)) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  return NextResponse.json(await publishDue(serviceClient()));
}
