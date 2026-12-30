import { NextRequest, NextResponse, after } from 'next/server';
import Stripe from 'stripe';
import { createClient } from '@supabase/supabase-js';
import { trackPaidSession } from '@/lib/opinlyStripe';
import { finishSetup, warnIfPaidTwice } from '@/lib/autopayRepo';
import { markInvoicePaid } from '@/lib/invoicePayment';
import { sendPaymentReceipt } from '@/lib/paymentReceipt';

function getServiceClient() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error('Missing Supabase service env vars');
  return createClient(url, key, { auth: { persistSession: false } });
}

export async function POST(req: NextRequest) {
  const stripeKey = process.env.STRIPE_SECRET_KEY;
  const webhookSecret = process.env.STRIPE_WEBHOOK_SECRET;
  if (!stripeKey || !webhookSecret) {
    return NextResponse.json({ error: 'Stripe not configured' }, { status: 500 });
  }

  const stripe = new Stripe(stripeKey, { apiVersion: '2026-03-25.dahlia' as never });
  const body = await req.text();
  const sig = req.headers.get('stripe-signature') ?? '';

  let event: Stripe.Event;
  try {
    event = stripe.webhooks.constructEvent(body, sig, webhookSecret);
  } catch {
    return NextResponse.json({ error: 'Webhook signature invalid' }, { status: 400 });
  }

  if (event.type === 'checkout.session.completed') {
    const session = event.data.object as Stripe.Checkout.Session;
    // A card saved for automatic payments (104).
    if (session.mode === 'setup' && session.metadata?.autopayId) {
      const saved = await finishSetup(getServiceClient(), stripe, session.id);
      if (!saved.ok) console.error('[stripe] autopay card not saved:', saved.error, session.id);
    } else if (session.metadata?.invoiceId) {
      // Checks the amount collected against the invoice before marking it paid.
      const result = await markInvoicePaid(getServiceClient(), session);
      if (result.ok) {
        after(() => trackPaidSession(session, result.invoiceId));
        // The receipt, once — whichever of this and the return-page confirm recorded the payment.
        if (!result.fresh) after(() => warnIfPaidTwice(getServiceClient(), result.invoiceId, session).catch((e) => console.error('[stripe]', e)));
        if (result.fresh) after(() => sendPaymentReceipt(getServiceClient(), result.invoiceId, result.part ?? 'full', 'card', result.index).then((r) => { if (!r.ok) console.error('[receipt]', r.error); }));
      }
      else console.error('[stripe] webhook did not mark invoice paid:', result.reason, session.id);
    }
  }

  return NextResponse.json({ received: true });
}
