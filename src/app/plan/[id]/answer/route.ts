export const runtime = 'nodejs';
export const maxDuration = 60;

// A client's answer to their monthly plan (105): approve (typed name + tick),
// add a card, or say no. The link's key is checked every time; amounts come from
// the plan (the request only repeats what they saw).

import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { approvePlan, declinePlan, planCard } from '@/lib/monthlyPlans';
import { proposalServiceClient } from '@/lib/proposalAccess';
import { parseIpAddress } from '@/lib/proposalSignature';
import { allow } from '@/lib/rateLimit';
import { SITE_URL } from '@/lib/seo';

const token = z.string().min(10).max(128);
const yes = z.literal(true, { message: 'Tick the box to agree' });
const schema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('approve'), token, name: z.string().trim().min(2, 'Type your full name to approve').max(160), agreed: yes, pay_by: z.enum(['card', 'invoice']), monthly_cents: z.number().int(), starts_on: z.string().max(10) }),
  z.object({ action: z.literal('card'), token, agreed: yes, monthly_cents: z.number().int() }),
  z.object({ action: z.literal('decline'), token, reason: z.string().trim().max(1000).default('') }),
]);

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message ?? 'Check the form and try again.' }, { status: 400 });
  const b = parsed.data;
  try {
    const db = proposalServiceClient();
    if (!(await allow(db, req, 'monthly_plan', 20, 60 * 60 * 1000))) return NextResponse.json({ error: 'Too many tries. Please wait an hour and try again.' }, { status: 429 });
    const who = {
      ip: parseIpAddress(req.headers.get('x-forwarded-for')), userAgent: req.headers.get('user-agent'),
      // Back to our own site only, never a caller-supplied origin.
      origin: process.env.NODE_ENV === 'development' ? req.nextUrl.origin : SITE_URL,
    };
    const r = b.action === 'approve' ? await approvePlan(db, id, b.token, b, who)
      : b.action === 'card' ? await planCard(db, id, b.token, b.monthly_cents, who)
      : await declinePlan(db, id, b.token, b.reason || null);
    if (!r.ok) return NextResponse.json({ error: r.error }, { status: r.status ?? 400 });
    return NextResponse.json({ ok: true, url: 'url' in r ? r.url : undefined, note: 'note' in r ? r.note : undefined });
  } catch (e) {
    console.error('[monthly plan]', b.action, e instanceof Error ? e.message : 'error');
    return NextResponse.json({ error: 'We couldn’t record that. Please try again.' }, { status: 500 });
  }
}
