export const runtime = 'nodejs';

// Pay over time on request (migration 082): the client chose Pay over time
// when they accepted. POST { payment_plan } saves Lauren's plan on the estimate
// and sends the invoice (src/lib/payOverTime.ts → sendPlanInvoice).

import { NextResponse } from 'next/server';
import { z } from 'zod';
import { badRequest, requireAdmin } from '@/lib/adminAuth';
import { paymentPlanSchema } from '@/lib/paymentPlan';
import { sendPlanInvoice } from '@/lib/payOverTime';

type Ctx = { params: Promise<{ id: string }> };

const schema = z.object({ payment_plan: paymentPlanSchema });

export async function POST(req: Request, { params }: Ctx) {
  const auth = await requireAdmin(req);
  if (!auth.ok) return auth.response;
  const { id } = await params;
  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return badRequest(parsed.error.issues[0]?.message ?? 'Invalid payment plan');
  const r = await sendPlanInvoice(auth.db, id, parsed.data.payment_plan);
  return r.ok ? NextResponse.json({ ok: true, data: r }) : badRequest(r.error);
}
