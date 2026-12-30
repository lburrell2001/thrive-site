'use client';

// What can be done with a client's monthly plan (105): remind or take back an
// offer, finish a set-up that was cut off, end a running one.

import { useState } from 'react';
import p from '../proposals/proposals.module.css';
import { apiSend } from '../proposals/adminApi';
import type { MonthlyPlanView } from '@/lib/monthlyPlan';

export function PlanActions({ plan, onDone, canEnd = false }: { plan: MonthlyPlanView; onDone: (message: string, tone?: 'ok' | 'error') => void; canEnd?: boolean }) {
  const [busy, setBusy] = useState(false);
  async function run(action: 'remind' | 'cancel' | 'retry' | 'end', done: string, ask?: string) {
    if (ask && !window.confirm(ask)) return;
    setBusy(true);
    try {
      await apiSend('/api/admin/monthly', 'POST', { action, id: plan.id });
      onDone(done);
    } catch (e) {
      onDone(e instanceof Error ? e.message : 'That didn’t work', 'error');
    }
    setBusy(false);
  }
  const btn = `${p.btn} ${p.btnSmall}`;
  if (plan.state === 'offered') return <>
    <button type="button" className={btn} disabled={busy} onClick={() => run('remind', 'Reminder sent.', `Email ${plan.sent_to ?? 'them'} a reminder about ${plan.name}?`)}>Remind</button>
    <button type="button" className={btn} disabled={busy} onClick={async () => { try { await navigator.clipboard.writeText(plan.link); onDone('Their link is copied.'); } catch { onDone('Could not copy the link', 'error'); } }}>Copy link</button>
    <button type="button" className={btn} disabled={busy} onClick={() => run('cancel', 'Offer taken back.', `Take back the offer of ${plan.name}? Their link stops working.`)}>Take back</button>
  </>;
  if (plan.state === 'approved') return <button type="button" className={btn} disabled={busy} onClick={() => run('retry', `${plan.name} is set up.`)}>{busy ? 'One moment…' : 'Finish setting it up'}</button>;
  if (canEnd && (plan.state === 'active' || plan.state === 'paused')) return (
    <button type="button" className={btn} disabled={busy} onClick={() => run('end', `${plan.name} ended.`, `End ${plan.name}? No more invoices are made or charged, and its project and deal close. If they pay automatically, they’re emailed that it has ended. Unpaid invoices stay owed.`)}>End the plan</button>
  );
  return null;
}
