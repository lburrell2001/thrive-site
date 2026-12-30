export const runtime = 'nodejs';

// The signed-in client's automatic payments (104): what's offered or on, agree
// and add a card, change the card, turn it off. Amounts come from the schedule,
// never from the request (the request only repeats the one they saw).

import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { autopayFor, finishSetup, startSetup, stopAutopay, stripeClient } from '@/lib/autopayRepo';
import { requirePortalClient } from '@/lib/portalAuth';
import { SITE_URL } from '@/lib/seo';

const bodySchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('start'), id: z.string().uuid(), agreed: z.literal(true), amount_cents: z.number().int(), use_saved_card: z.boolean().optional() }),
  z.object({ action: z.literal('card'), id: z.string().uuid() }),
  z.object({ action: z.literal('off'), id: z.string().uuid() }),
  z.object({ action: z.literal('finish'), session_id: z.string().regex(/^cs_[A-Za-z0-9_]+$/).max(200) }),
]);

export async function GET(req: Request) {
  const auth = await requirePortalClient(req);
  if (!auth.ok) return auth.response;
  return NextResponse.json({ autopay: await autopayFor(auth.db, auth.user.id) }, { headers: { 'Cache-Control': 'no-store' } });
}

export async function POST(req: NextRequest) {
  const auth = await requirePortalClient(req);
  if (!auth.ok) return auth.response;
  const parsed = bodySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: 'Something’s missing. Refresh the page and try again.' }, { status: 400 });
  const b = parsed.data;
  const stripe = stripeClient();
  if (!stripe) return NextResponse.json({ error: 'Payments are unavailable right now.' }, { status: 500 });
  try {
    const r = b.action === 'off' ? await stopAutopay(auth.db, { id: b.id, clientId: auth.user.id }, 'client', stripe)
      : b.action === 'finish' ? await finishSetup(auth.db, stripe, b.session_id, auth.user.id)
      : await startSetup(auth.db, stripe, {
          id: b.id, clientId: auth.user.id, cardOnly: b.action === 'card',
          ...(b.action === 'start' ? { agreed: b.agreed, amountCents: b.amount_cents, useSavedCard: b.use_saved_card } : {}),
          ip: req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ?? null, userAgent: req.headers.get('user-agent'),
          // Back to our own site only, never a caller-supplied origin.
          origin: process.env.NODE_ENV === 'development' ? req.nextUrl.origin : SITE_URL,
        });
    if (!r.ok) return NextResponse.json({ error: r.error }, { status: r.status ?? 400 });
    return NextResponse.json({ ...('url' in r && r.url ? { url: r.url } : {}), autopay: await autopayFor(auth.db, auth.user.id) });
  } catch (e) {
    console.error('[autopay]', b.action, e instanceof Error ? e.message : e);
    return NextResponse.json({ error: 'That didn’t work. Please try again.' }, { status: 500 });
  }
}
