'use client';

// Adding or editing an intern. Under 18 opens the parent/guardian fields;
// turning it off clears them, after asking.

import { useState } from 'react';
import p from '../proposals/proposals.module.css';
import s from './interns.module.css';
import { ENGAGEMENT_LABEL, INTERN_STATUSES, INTERN_STATUS_LABEL, type Engagement, type Intern } from '@/lib/interns';

export type InternInput = Omit<Intern, 'id' | 'created_at'>;
const BLANK: InternInput = {
  name: '', email: null, phone: null, role: null, engagement: 'ongoing', start_date: null, status: 'active', is_minor: false,
  guardian_name: null, guardian_email: null, guardian_phone: null, notes: null,
};

export function InternForm({ intern, onSave, onCancel }: { intern?: Intern; onSave: (v: InternInput) => Promise<void>; onCancel: () => void }) {
  const [v, setV] = useState<InternInput>(() => {
    if (!intern) return BLANK;
    const { name, email, phone, role, engagement, start_date, status, is_minor, guardian_name, guardian_email, guardian_phone, notes } = intern;
    return { name, email, phone, role, engagement, start_date, status, is_minor, guardian_name, guardian_email, guardian_phone, notes };
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const set = (patch: Partial<InternInput>) => setV((c) => ({ ...c, ...patch }));

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    setBusy(true); setError('');
    try { await onSave(v); } catch (err) { setError(err instanceof Error ? err.message : 'Could not save'); setBusy(false); }
  }

  function setMinor(on: boolean) {
    const filled = v.guardian_name || v.guardian_email || v.guardian_phone;
    if (!on && filled && !confirm('Turn off “Under 18”? The parent or guardian’s details are removed when you save.')) return;
    set(on ? { is_minor: true } : { is_minor: false, guardian_name: null, guardian_email: null, guardian_phone: null });
  }

  const field = (key: 'name' | 'email' | 'phone' | 'role' | 'guardian_name' | 'guardian_email' | 'guardian_phone', label: string, type = 'text', required = false) => (
    <label className={p.field}>
      <span className={p.label}>{label}</span>
      <input className={p.input} type={type} value={v[key] ?? ''} required={required} autoComplete="off" onChange={(e) => set({ [key]: e.target.value })} />
    </label>
  );

  return (
    <form onSubmit={submit}>
      <div className={s.fields}>
        {field('name', 'Name', 'text', true)}
        {field('role', 'Role or title')}
        {field('email', 'Email', 'email')}
        {field('phone', 'Phone', 'tel')}
        <label className={p.field}>
          <span className={p.label}>Type</span>
          <select className={p.select} value={v.engagement} onChange={(e) => set({ engagement: e.target.value as Engagement })}>
            {(Object.keys(ENGAGEMENT_LABEL) as Engagement[]).map((x) => <option key={x} value={x}>{ENGAGEMENT_LABEL[x]}</option>)}
          </select>
          {v.engagement === 'project' && <span className={p.hint}>Dates and fees go on each project, on their page.</span>}
        </label>
        <label className={p.field}>
          <span className={p.label}>Status</span>
          <select className={p.select} value={v.status} onChange={(e) => set({ status: e.target.value as Intern['status'] })}>
            {INTERN_STATUSES.map((x) => <option key={x} value={x}>{INTERN_STATUS_LABEL[x]}</option>)}
          </select>
        </label>
        {v.engagement === 'ongoing' && (
          <label className={p.field}>
            <span className={p.label}>Start date</span>
            <input className={p.input} type="date" value={v.start_date ?? ''} onChange={(e) => set({ start_date: e.target.value || null })} />
          </label>
        )}
        <label className={`${s.check} ${s.wide}`}>
          <input type="checkbox" checked={v.is_minor} onChange={(e) => setMinor(e.target.checked)} />
          <span>Under 18 (agreements go to their parent or guardian)</span>
        </label>
        {v.is_minor && (
          <div className={s.guardian}>
            <div className={s.wide}>{field('guardian_name', 'Parent or guardian’s name', 'text', true)}</div>
            {field('guardian_email', 'Parent or guardian’s email', 'email')}
            {field('guardian_phone', 'Parent or guardian’s phone', 'tel')}
          </div>
        )}
        <label className={`${p.field} ${s.wide}`}>
          <span className={p.label}>Notes</span>
          <textarea className={p.textarea} value={v.notes ?? ''} maxLength={8000} onChange={(e) => set({ notes: e.target.value })} />
        </label>
      </div>
      {error && <p className={s.error} role="alert">{error}</p>}
      <div className={s.actions}>
        <button type="submit" className={`${p.btn} ${p.btnPrimary}`} disabled={busy}>{busy ? 'Saving…' : intern ? 'Save' : 'Add intern'}</button>
        <button type="button" className={p.btn} disabled={busy} onClick={onCancel}>Cancel</button>
      </div>
    </form>
  );
}
