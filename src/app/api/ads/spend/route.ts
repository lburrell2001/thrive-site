export const runtime = 'nodejs';

// Google Ads spend, sent daily by scripts/google-ads-spend-sync.js. The only
// caller is that script, so the shared secret is the whole sign-in.

import { NextResponse } from 'next/server';
import { serviceClient } from '@/lib/adminAuth';
import { saveSpend, spendSchema } from '@/lib/adSpend';
import { safeEquals } from '@/lib/safeEquals';

export async function POST(req: Request) {
  // safeEquals is false when either side is missing, so no secret set = closed.
  if (!safeEquals(req.headers.get('X-Ads-Sync-Secret'), process.env.ADS_SYNC_SECRET)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const parsed = spendSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    return NextResponse.json({ error: `Row data not accepted: ${issue?.path.join('.') || 'body'}: ${issue?.message ?? 'invalid'}` }, { status: 400 });
  }
  try {
    return NextResponse.json({ ok: true, saved: await saveSpend(serviceClient(), parsed.data) });
  } catch (error) {
    console.error('Ad spend not saved:', error instanceof Error ? error.message : error);
    return NextResponse.json({ error: 'Could not save. Has migration 099 been run?' }, { status: 500 });
  }
}
