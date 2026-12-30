'use client';

import { useState } from 'react';
import { usd, longDay } from '@/lib/autopay';
import type { ClientPlan } from '@/lib/monthlyPlans';

export function PlanView({ plan, token, cardError }: { plan: ClientPlan; token: string; cardError: string | null }) {
  const [name, setName] = useState('');
  const [agreed, setAgreed] = useState(false);
  const [payBy, setPayBy] = useState<'card' | 'invoice'>('card');
  const [saying, setSaying] = useState(false);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState<'approved' | 'declined' | null>(null);
  const [note, setNote] = useState('');

  async function post(body: Record<string, unknown>): Promise<{ url?: string; note?: string } | null> {
    setBusy(true); setError('');
    try {
      const res = await fetch(`/plan/${plan.id}/answer`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token, ...body }) });
      const r = (await res.json().catch(() => ({}))) as { url?: string; note?: string; error?: string };
      if (res.ok) {
        if (r.url) { window.location.assign(r.url); return r; }
        setBusy(false);
        return r;
      }
      setError(r.error ?? 'Something went wrong. Please try again.');
    } catch {
      setError('We couldn’t reach the server. Check your connection and try again.');
    }
    setBusy(false);
    return null;
  }

  async function approve(e: React.FormEvent) {
    e.preventDefault();
    if (busy || !agreed || name.trim().length < 2) return;
    const r = await post({ action: 'approve', name: name.trim(), agreed, pay_by: payBy, monthly_cents: plan.monthly_cents, starts_on: plan.starts_on });
    if (r && !r.url) { setNote(r.note ?? ''); setDone('approved'); window.scrollTo({ top: 0 }); }
  }
  async function decline(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    if (await post({ action: 'decline', reason: reason.trim() })) { setDone('declined'); window.scrollTo({ top: 0 }); }
  }

  const state = done ?? plan.state;
  if (state === 'declined') {
    return (
      <main className="agreement"><div className="agreementPaper">
        <h1 className="agreementTitle">Thanks For Letting Me Know</h1>
        <p>No plan has been started and nothing will be charged. If you change your mind, just reply to my email.</p>
      </div></main>
    );
  }

  const addCard = state === 'approved' && !done && plan.paying?.by === 'add_card';
  return (
    <main className="agreement">
      {state === 'approved' && (
        <p className="proposalNotice proposalNoticeGood" role="status" style={{ marginBottom: 16 }}>
          {note || (plan.paying?.by === 'card' && !done
            ? `You’re all set. ${plan.paying.card} is charged ${usd(plan.monthly_cents)} each month.`
            : addCard ? 'Your plan is approved. One more step: add your card below.'
            : 'You’re all set! Each month’s invoice comes by email, and you can pay it in your portal.')}
        </p>
      )}
      {cardError && <p className="proposalNotice proposalNoticeWarn" role="alert" style={{ marginBottom: 16 }}>{cardError}</p>}
      <div className="agreementPaper">
        <h1 className="agreementTitle">{plan.name}</h1>
        <p style={{ margin: '0 0 4px', fontSize: 'clamp(30px, 6vw, 44px)', fontWeight: 700, letterSpacing: '-0.08em' }}>{usd(plan.monthly_cents)} <span style={{ fontSize: '0.5em', letterSpacing: '-0.055em' }}>a month</span></p>
        {plan.discount_percent && plan.regular_cents && <p style={{ margin: '0 0 12px', color: '#555' }}>{plan.discount_percent}% nonprofit discount, from {usd(plan.regular_cents)}</p>}
        <dl className="pdSummary" style={{ marginTop: 16 }}>
          <div><dt>Starts</dt><dd>{longDay(plan.starts_on)}</dd></div>
          {plan.hours_per_month && <div><dt>Hours included</dt><dd>{plan.hours_per_month} a month</dd></div>}
          <div><dt>Length</dt><dd>{plan.minimum_months ? `At least ${plan.minimum_months} month${plan.minimum_months === 1 ? '' : 's'}` : 'Month to month'}</dd></div>
          <div><dt>To cancel</dt><dd>14 days’ written notice</dd></div>
        </dl>
        <div className="agreementBody">
          <h3>What’s Included</h3>
          <p style={{ whiteSpace: 'pre-line' }}>{plan.description}</p>
          {plan.note && state === 'open' && <><h3>A Note From Me</h3><p style={{ whiteSpace: 'pre-line' }}>{plan.note}</p></>}
          {state === 'approved' && !done && <><h3>What You Approved</h3><p>{plan.terms}</p></>}
        </div>

        {addCard && (
          <form className="agreementForm" onSubmit={(e) => { e.preventDefault(); if (!busy && agreed) void post({ action: 'card', agreed, monthly_cents: plan.monthly_cents }); }}>
            <label className="agreementAgree"><input type="checkbox" checked={agreed} onChange={(e) => setAgreed(e.target.checked)} /><span>{plan.consent}</span></label>
            {error && <p className="agreementError" role="alert">{error}</p>}
            <button type="submit" className="proposalFooterAction proposalFooterActionPrimary" disabled={busy || !agreed}>{busy ? 'Opening…' : 'Add My Card'}</button>
          </form>
        )}

        {state === 'open' && !saying && (
          <form className="agreementForm" onSubmit={approve} noValidate>
            <div className="pdOptions" role="radiogroup" aria-label="How you’d like to pay">
              {([['card', 'Pay Automatically', 'Your card is charged each month. Turn it off any time.'], ['invoice', 'Pay Each Invoice', 'I email you an invoice each month to pay in your portal.']] as const).map(([v, label, text]) => (
                <label key={v} className={`pdOption ${payBy === v ? 'pdOn' : ''}`}>
                  <input type="radio" name="pay" checked={payBy === v} onChange={() => { setPayBy(v); setAgreed(false); }} />
                  <span className="pdOptionName">{label}</span>
                  <span className="pdExtraDesc">{text}</span>
                </label>
              ))}
            </div>
            <label className="agreementField"><span>Type your full name to approve</span>
              <input value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" maxLength={160} required /></label>
            <label className="agreementAgree"><input type="checkbox" checked={agreed} onChange={(e) => setAgreed(e.target.checked)} />
              <span>{plan.terms}{payBy === 'card' ? ` ${plan.consent}` : ''}</span></label>
            {error && <p className="agreementError" role="alert">{error}</p>}
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10 }}>
              <button type="submit" className="proposalFooterAction proposalFooterActionPrimary" disabled={busy || !agreed || name.trim().length < 2}>
                {busy ? 'One moment…' : payBy === 'card' ? 'Approve And Add My Card' : 'Approve My Plan'}</button>
              <button type="button" className="proposalFooterAction" disabled={busy} onClick={() => { setSaying(true); setError(''); }}>Not Right Now</button>
            </div>
          </form>
        )}
        {state === 'open' && saying && (
          <form className="agreementForm" onSubmit={decline}>
            <label className="agreementField"><span>Anything you’d like me to know? (optional)</span>
              <input value={reason} onChange={(e) => setReason(e.target.value)} maxLength={1000} placeholder="Maybe later, or a smaller plan" /></label>
            {error && <p className="agreementError" role="alert">{error}</p>}
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10 }}>
              <button type="submit" className="proposalFooterAction proposalFooterActionPrimary" disabled={busy}>{busy ? 'Sending…' : 'No Thanks'}</button>
              <button type="button" className="proposalFooterAction" disabled={busy} onClick={() => setSaying(false)}>Back To The Plan</button>
            </div>
          </form>
        )}
      </div>
    </main>
  );
}
