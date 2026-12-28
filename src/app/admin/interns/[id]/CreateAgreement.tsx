'use client';

// Writing an agreement from the template: scope, fee and dates filled in from
// what's known and editable, the PDF to check, and the address it goes to in
// plain sight before Send. The server works that address out for itself.

import { useState } from 'react';
import p from '../../proposals/proposals.module.css';
import w from '../../crm/workspace.module.css';
import s from '../interns.module.css';
import { apiSend } from '../../proposals/adminApi';
import { agreementRecipient, centsFrom, defaultCover, type Intern, type InternAgreement, type InternPayment } from '@/lib/interns';
import { Dialog } from '../Dialog';
import { openInTab } from './openInTab';

const money = (cents: number | null | undefined) => (cents == null ? '' : (cents / 100).toFixed(2).replace(/\.00$/, ''));

export function CreateAgreement({ intern, draft, agreements, payments, onClose, onDone }: {
  intern: Intern; draft: InternAgreement | null; agreements: InternAgreement[]; payments: InternPayment[];
  onClose: () => void; onDone: (message: string) => void;
}) {
  const to = agreementRecipient(intern);
  const [draftId, setDraftId] = useState(draft?.id ?? null);
  const [v, setV] = useState(() => {
    // A new one starts from a pending payment, else the last agreement, else their role.
    const owed = payments.find((x) => x.status === 'pending');
    const last = agreements.find((a) => a.generated && a.scope);
    const from = draft ?? {
      scope: owed?.project ?? last?.scope ?? intern.role ?? '', fee_cents: owed?.amount_cents ?? last?.fee_cents ?? null,
      start_date: intern.start_date, due_date: null, cover_message: null,
    };
    return {
      scope: from.scope ?? '', fee: money(from.fee_cents), start_date: from.start_date ?? '', due_date: from.due_date ?? '',
      cover_message: from.cover_message ?? defaultCover(to.kind, intern.name.trim().split(/\s+/)[0]),
    };
  });
  const [busy, setBusy] = useState<'' | 'preview' | 'save' | 'send'>('');
  const [error, setError] = useState('');
  const set = (patch: Partial<typeof v>) => setV((c) => ({ ...c, ...patch }));
  const base = `/api/interns/${intern.id}/agreements`;
  const who = to.kind === 'guardian' ? 'parent/guardian' : 'intern';
  const sameEmail = to.kind === 'guardian' && !!to.email && to.email === intern.email;

  function data() {
    const fee_cents = centsFrom(v.fee);
    if (fee_cents === null) throw new Error('Type the fee like 250 or 250.00, or 0 if it’s unpaid');
    if (!v.scope.trim()) throw new Error('Describe the work');
    if (!v.due_date) throw new Error('Pick the due date');
    return { scope: v.scope, fee_cents, start_date: v.start_date || null, due_date: v.due_date, cover_message: v.cover_message };
  }

  async function save(): Promise<string> {
    const r = await apiSend<{ id: string }>(base, 'POST', { action: 'save_draft', draft_id: draftId, data: data() });
    setDraftId(r.id);
    return r.id;
  }

  async function run(kind: 'preview' | 'save' | 'send', what: () => Promise<void>) {
    if (busy) return;
    setBusy(kind); setError('');
    try { await what(); } catch (e) { setError(e instanceof Error ? e.message : 'Something went wrong'); }
    setBusy('');
  }

  const preview = () => run('preview', () => openInTab(async () => {
    const { pdf } = await apiSend<{ pdf: string }>(base, 'POST', { action: 'preview', data: data() });
    const url = URL.createObjectURL(new Blob([Uint8Array.from(atob(pdf), (c) => c.charCodeAt(0))], { type: 'application/pdf' }));
    setTimeout(() => URL.revokeObjectURL(url), 5 * 60_000);
    return url;
  }));

  const send = () => run('send', async () => {
    data();
    if (!to.email) throw new Error('Add their email first.');
    if (!confirm(`Send this agreement to the ${who}, ${to.name}, at ${to.email}?`)) return;
    const id = await save();
    const r = await apiSend<{ to: string }>(`${base}/${id}`, 'POST', { action: 'send', to: to.email });
    onDone(`Sent to ${r.to}.`);
  });

  return (
    <Dialog title="Create Agreement" onClose={() => { if (!busy) onClose(); }}>
      {to.email ? (
        <p className={s.goingTo}>
          Goes to the {who}{to.kind === 'guardian' ? ` (${intern.name} is under 18)` : ''}: {to.name}
          <strong>{to.email}</strong>
        </p>
      ) : (
        <p className={s.warn}>{to.kind === 'guardian' ? 'Add the parent or guardian’s email to their details before you can send this.' : 'Add their email to their details before you can send this.'}</p>
      )}
      {sameEmail && <p className={s.warn}>The parent or guardian’s email is the same as the intern’s. Check it’s really the parent’s before you send.</p>}

      <form onSubmit={(e) => { e.preventDefault(); void send(); }}>
        <div className={s.fields}>
          <label className={`${p.field} ${s.wide}`}><span className={p.label}>The work (scope)</span>
            <textarea className={p.textarea} value={v.scope} maxLength={6000} rows={6} onChange={(e) => set({ scope: e.target.value })} />
            <span className={p.hint}>Start a line with “- ” for a list.</span></label>
          <label className={`${p.field} ${s.wide}`}><span className={p.label}>Fee</span>
            <input className={p.input} inputMode="decimal" placeholder="$250, or 0 if it’s unpaid" value={v.fee} onChange={(e) => set({ fee: e.target.value })} /></label>
          <label className={p.field}><span className={p.label}>Start date (optional)</span>
            <input className={p.input} type="date" value={v.start_date} onChange={(e) => set({ start_date: e.target.value })} /></label>
          <label className={p.field}><span className={p.label}>Due date</span>
            <input className={p.input} type="date" value={v.due_date} onChange={(e) => set({ due_date: e.target.value })} /></label>
          <label className={`${p.field} ${s.wide}`}><span className={p.label}>Message in the email</span>
            <textarea className={p.textarea} value={v.cover_message} maxLength={3000} rows={4} onChange={(e) => set({ cover_message: e.target.value })} /></label>
        </div>
        <p className={w.muted} style={{ fontSize: 12.5, margin: '0 0 14px' }}>
          The email has the PDF attached and a private link to sign online. The rest of the wording is in Contracts → Templates.
        </p>
        {error && <p className={s.error} role="alert">{error}</p>}
        <div className={s.actions}>
          <button type="button" className={p.btn} disabled={!!busy} onClick={() => void preview()}>{busy === 'preview' ? 'Making the PDF…' : 'Preview PDF'}</button>
          <button type="button" className={p.btn} disabled={!!busy} onClick={() => void run('save', async () => { await save(); onDone('Draft saved.'); })}>{busy === 'save' ? 'Saving…' : 'Save draft'}</button>
          <button type="button" className={p.btn} disabled={!!busy} onClick={onClose}>Cancel</button>
          <button type="submit" className={`${p.btn} ${p.btnPrimary}`} disabled={!!busy || !to.email} style={{ whiteSpace: 'normal' }}>
            {busy === 'send' ? 'Sending…' : to.email ? `Send to ${who}: ${to.email}` : 'Send'}
          </button>
        </div>
      </form>
    </Dialog>
  );
}
