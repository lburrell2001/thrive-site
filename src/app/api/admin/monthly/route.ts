export const runtime = 'nodejs';
export const maxDuration = 60;

// Moving clients to monthly (105, src/lib/monthlyPlans.ts). GET ?contact= |
// ?client= (&project=): what the "Move to monthly" window needs; GET alone:
// Home's "Offer a monthly plan". POST { action }: send (emails the plan to
// approve), start (they already agreed), remind, cancel, retry, end, dismiss.

import { NextResponse } from 'next/server';
import { z } from 'zod';
import { badRequest, requireAdmin } from '@/lib/adminAuth';
import { cancelPlan, dismissOffer, endPlan, monthlyHome, planOptions, remindPlan, retryPlan, sendPlan, startAgreedPlan } from '@/lib/monthlyPlans';

const uuid = z.string().uuid();

export async function GET(req: Request) {
  const auth = await requireAdmin(req);
  if (!auth.ok) return auth.response;
  const q = new URL(req.url).searchParams;
  const id = (k: string) => { const v = q.get(k); return v && uuid.safeParse(v).success ? v : undefined; };
  const contactId = id('contact');
  const clientId = id('client');
  if (!contactId && !clientId) return NextResponse.json({ ok: true, data: await monthlyHome(auth.db) });
  const r = await planOptions(auth.db, { contactId, clientId, projectId: id('project') });
  return r.ok ? NextResponse.json({ ok: true, data: r.data }) : badRequest(r.error, r.status);
}

const plan = z.object({
  contact_id: uuid,
  source_project_id: uuid.nullable(),
  finish_source: z.boolean(),
  name: z.string().trim().min(1, 'Name the plan').max(200),
  description: z.string().trim().min(1, 'Say what’s included').max(2000),
  monthly_cents: z.number().int().min(100, 'Type the monthly price').max(5_000_000),
  regular_cents: z.number().int().positive().nullable(),
  discount_percent: z.number().positive().max(100).nullable(),
  hours_per_month: z.number().positive().max(300).nullable(),
  starts_on: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Pick the start date').refine((d) => !Number.isNaN(Date.parse(d)), 'Pick the start date'),
  minimum_months: z.number().int().min(1).max(60).nullable(),
  note: z.string().trim().max(2000).nullable(),
});

const body = z.discriminatedUnion('action', [
  z.object({ action: z.literal('send'), plan }),
  z.object({ action: z.literal('start'), plan, tell: z.enum(['autopay', 'confirm', 'none']) }),
  z.object({ action: z.literal('remind'), id: uuid }),
  z.object({ action: z.literal('cancel'), id: uuid }),
  z.object({ action: z.literal('retry'), id: uuid }),
  z.object({ action: z.literal('end'), id: uuid }),
  z.object({ action: z.literal('dismiss'), project_id: uuid }),
]);

export async function POST(req: Request) {
  const auth = await requireAdmin(req);
  if (!auth.ok) return auth.response;
  const parsed = body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return badRequest(parsed.error.issues[0]?.message ?? 'Invalid request');
  const b = parsed.data;
  const db = auth.db;
  try {
    const r = b.action === 'send' ? await sendPlan(db, b.plan)
      : b.action === 'start' ? await startAgreedPlan(db, b.plan, b.tell)
      : b.action === 'remind' ? await remindPlan(db, b.id)
      : b.action === 'cancel' ? await cancelPlan(db, b.id)
      : b.action === 'retry' ? await retryPlan(db, b.id)
      : b.action === 'end' ? await endPlan(db, b.id)
      : await dismissOffer(db, b.project_id);
    return r.ok ? NextResponse.json({ ok: true, data: r }) : badRequest(r.error, r.status);
  } catch (e) {
    console.error('[monthly plan]', b.action, e);
    return badRequest(e instanceof Error ? e.message : 'That didn’t work. Please try again.', 500);
  }
}
