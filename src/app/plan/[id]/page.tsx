// A client's monthly plan (migration 105), from the link in its email: what's
// included, the price and dates, and approve or say no. Coming back from
// Stripe's card page (?setup_id=) saves the card here.

import { after } from 'next/server';
import { finishSetup, stripeClient } from '@/lib/autopayRepo';
import { BUSINESS } from '@/lib/business';
import { clientPlan, markViewed, planClient } from '@/lib/monthlyPlans';
import { firstParam, proposalServiceClient } from '@/lib/proposalAccess';
import { PlanView } from './PlanView';

export const dynamic = 'force-dynamic';

type Props = { params: Promise<{ id: string }>; searchParams: Promise<{ t?: string | string[]; setup_id?: string | string[] }> };

export default async function PlanPage({ params, searchParams }: Props) {
  const { id } = await params;
  const q = await searchParams;
  const token = firstParam(q.t);
  const db = proposalServiceClient();

  let cardError: string | null = null;
  const session = firstParam(q.setup_id);
  if (session && token && /^cs_[A-Za-z0-9_]{1,190}$/.test(session)) {
    const client = await planClient(db, id, token);
    const stripe = stripeClient();
    if (client && stripe) {
      const done = await finishSetup(db, stripe, session, client).catch(() => ({ ok: false as const, error: 'Your card wasn’t saved. Please try again.' }));
      if (!done.ok) cardError = done.error;
    }
  }

  const plan = await clientPlan(db, id, token);
  if (!plan) {
    return (
      <main className="agreement">
        <div className="agreementPaper">
          <h1 className="agreementTitle">This Link Isn’t Working</h1>
          <p>The plan may have changed or ended. Reply to the email it came in, or write to me at <a href={`mailto:${BUSINESS.email}`}>{BUSINESS.email}</a>, and I’ll help.</p>
        </div>
      </main>
    );
  }
  if (plan.state === 'open') after(() => markViewed(db, id));
  return <PlanView plan={plan} token={token!} cardError={cardError} />;
}
