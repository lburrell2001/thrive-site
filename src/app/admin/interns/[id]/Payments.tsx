'use client';

// An intern's payments: a record of what was paid or is owed. No money moves.

import { useState } from 'react';
import p from '../../proposals/proposals.module.css';
import w from '../../crm/workspace.module.css';
import s from '../interns.module.css';
import { apiSend, formatDate, formatMoneyCents } from '../../proposals/adminApi';
import { useCrm } from '../../crm/CrmContext';
import { PAYMENT_METHODS, centsFrom, dallasDay, paymentTotals, type InternPayment, type InternProject } from '@/lib/interns';
import { Dialog } from '../Dialog';

export function Payments({ internId, projects, payments, reload }: { internId: string; projects: InternProject[]; payments: InternPayment[]; reload: () => Promise<void> }) {
  const { notify } = useCrm();
  const [editing, setEditing] = useState<InternPayment | 'new' | null>(null);
  const [busy, setBusy] = useState('');
  const totals = paymentTotals(payments);
  const url = (id?: string) => `/api/interns/${internId}/payments${id ? `/${id}` : ''}`;

  async function run(id: string, what: () => Promise<unknown>, done: string) {
    setBusy(id);
    try { await what(); await reload(); notify(done); } catch (e) { notify(e instanceof Error ? e.message : 'Could not do that', 'error'); }
    setBusy('');
  }

  return (
    <section className={w.card} aria-labelledby="payments-title">
      <div className={w.cardHead}>
        <h2 id="payments-title" className={w.cardTitle}>Payments</h2>
        <button type="button" className={`${p.btn} ${p.btnSmall} ${s.push}`} onClick={() => setEditing('new')}>+ Add payment</button>
      </div>
      <div className={s.entry}>
        <div className={s.line}><span>Total paid</span><strong style={{ fontSize: 22 }}>{formatMoneyCents(totals.paid)}</strong>
          {totals.pending > 0 && <span className={w.muted}>{formatMoneyCents(totals.pending)} pending</span>}</div>
      </div>
      {payments.length === 0 && <p className={w.empty}>No payments recorded yet.</p>}
      {payments.map((x) => {
        const about = [...new Set([projects.find((y) => y.id === x.project_id)?.name, x.project].filter(Boolean))].join(' · ');
        return (
        <div key={x.id} className={s.entry}>
          <div className={s.line}>
            <strong>{formatMoneyCents(x.amount_cents)}</strong>
            <span className={`${w.pill} ${x.status === 'paid' ? w.pillClient : w.pillProspect}`}>{x.status === 'paid' ? 'Paid' : 'Pending'}</span>
            <span className={w.muted}>{[formatDate(x.paid_on), x.method].filter(Boolean).join(' · ')}</span>
          </div>
          {(about || x.reference) && <div className={s.small}>{about}{x.reference && <span className={w.muted}>{about ? ' · ' : ''}Ref: {x.reference}</span>}</div>}
          <div className={s.actions}>
            {x.status === 'pending' && (
              <button type="button" className={`${p.btn} ${p.btnSmall} ${p.btnPrimary}`} disabled={!!busy}
                onClick={() => { const { id, ...rest } = x; void run(id, () => apiSend(url(id), 'PATCH', { ...rest, status: 'paid', paid_on: dallasDay() }), 'Marked paid today.'); }}>Mark paid today</button>
            )}
            <button type="button" className={`${p.btn} ${p.btnSmall}`} disabled={!!busy} onClick={() => setEditing(x)}>Edit</button>
            <button type="button" className={`${p.btn} ${p.btnSmall} ${p.btnDanger}`} disabled={!!busy}
              onClick={() => { if (confirm(`Delete this ${formatMoneyCents(x.amount_cents)} payment record?`)) void run(x.id, () => apiSend(url(x.id), 'DELETE'), 'Deleted.'); }}>Delete</button>
          </div>
        </div>
        );
      })}
      {editing && (
        <Dialog title={editing === 'new' ? 'Add A Payment' : 'Edit Payment'} onClose={() => setEditing(null)}>
          <PaymentForm payment={editing === 'new' ? null : editing} projects={projects} onCancel={() => setEditing(null)} onSave={async (v) => {
            await apiSend(editing === 'new' ? url() : url(editing.id), editing === 'new' ? 'POST' : 'PATCH', v);
            setEditing(null);
            notify('Saved.');
            await reload();
          }} />
        </Dialog>
      )}
    </section>
  );
}

export function PaymentForm({ payment, projects, forProject, onSave, onCancel }: {
  payment: InternPayment | null; projects: InternProject[]; /** A new one for this project, starting at what's left of its fee. */ forProject?: { id: string; cents: number }; onSave: (v: Omit<InternPayment, 'id'>) => Promise<void>; onCancel: () => void;
}) {
  const [amount, setAmount] = useState(payment ? (payment.amount_cents / 100).toFixed(2) : forProject?.cents ? (forProject.cents / 100).toFixed(2) : '');
  const [v, setV] = useState({
    paid_on: payment?.paid_on ?? dallasDay(), project: payment?.project ?? '', method: payment?.method ?? '',
    status: payment?.status ?? 'pending' as InternPayment['status'], reference: payment?.reference ?? '',
    project_id: payment ? payment.project_id : forProject?.id ?? null,
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const cents = centsFrom(amount);
    if (!cents) return setError('Type the amount like 150 or 150.00');
    setBusy(true); setError('');
    try { await onSave({ ...v, amount_cents: cents }); } catch (err) { setError(err instanceof Error ? err.message : 'Could not save'); setBusy(false); }
  }

  return (
    <form onSubmit={submit}>
      <div className={s.fields}>
        <label className={p.field}><span className={p.label}>Amount</span>
          <input className={p.input} inputMode="decimal" placeholder="$150" value={amount} onChange={(e) => setAmount(e.target.value)} required /></label>
        <label className={p.field}><span className={p.label}>Date</span>
          <input className={p.input} type="date" value={v.paid_on} onChange={(e) => setV({ ...v, paid_on: e.target.value })} required /></label>
        {projects.length > 0 && (
          <label className={`${p.field} ${s.wide}`}><span className={p.label}>Project</span>
            <select className={p.select} value={v.project_id ?? ''} onChange={(e) => setV({ ...v, project_id: e.target.value || null })}>
              <option value="">Not for a project</option>
              {projects.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
            </select></label>
        )}
        <label className={`${p.field} ${s.wide}`}><span className={p.label}>Description (optional)</span>
          <input className={p.input} value={v.project} maxLength={300} onChange={(e) => setV({ ...v, project: e.target.value })} /></label>
        <label className={p.field}><span className={p.label}>Method</span>
          <input className={p.input} list="intern-methods" value={v.method} maxLength={60} onChange={(e) => setV({ ...v, method: e.target.value })} />
          <datalist id="intern-methods">{PAYMENT_METHODS.map((m) => <option key={m} value={m} />)}</datalist></label>
        <label className={p.field}><span className={p.label}>Status</span>
          <select className={p.select} value={v.status} onChange={(e) => setV({ ...v, status: e.target.value as InternPayment['status'] })}>
            <option value="pending">Pending</option><option value="paid">Paid</option>
          </select></label>
        <label className={`${p.field} ${s.wide}`}><span className={p.label}>Reference note (optional)</span>
          <input className={p.input} value={v.reference} maxLength={300} placeholder="Check number, confirmation code…" onChange={(e) => setV({ ...v, reference: e.target.value })} /></label>
      </div>
      {error && <p className={s.error} role="alert">{error}</p>}
      <div className={s.actions}>
        <button type="submit" className={`${p.btn} ${p.btnPrimary}`} disabled={busy}>{busy ? 'Saving…' : 'Save'}</button>
        <button type="button" className={p.btn} disabled={busy} onClick={onCancel}>Cancel</button>
      </div>
    </form>
  );
}
