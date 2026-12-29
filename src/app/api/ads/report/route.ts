export const runtime = 'nodejs';

import { NextResponse } from 'next/server';
import { AD_RANGES } from '@/lib/adCampaigns';
import { badRequest, requireAdmin } from '@/lib/adminAuth';
import { loadAdReport } from '@/lib/adSpend';

/** Google Ads campaigns for the last ?days= days (7, 30, 90 or 365). */
export async function GET(req: Request) {
  const auth = await requireAdmin(req);
  if (!auth.ok) return auth.response;
  const days = Number(new URL(req.url).searchParams.get('days') ?? 30);
  if (!AD_RANGES.some((r) => r.days === days)) return badRequest('days must be 7, 30, 90 or 365');
  try {
    return NextResponse.json({ ok: true, data: await loadAdReport(auth.db, days) });
  } catch (error) {
    return badRequest(error instanceof Error ? error.message : 'Could not load ads', 500);
  }
}
