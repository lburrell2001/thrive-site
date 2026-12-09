'use client';

import { useEffect, useState } from 'react';
import p from '../../proposals/proposals.module.css';
import s from '../crm.module.css';
import { runAction } from '../runAction';
import { addLead } from './actions';

const SOURCES = ['Instagram', 'Facebook', 'Event', 'Referral', 'Google', 'Email outreach'];

/** Someone from a DM, an event or a referral. */
export function AddLeadDialog({ onClose, onAdded }: { onClose: () => void; onAdded: (contactId: string, dealId: string) => void }) {
  const [v, setV] = useState({ name: '', company: '', email: '', phone: '', instagram: '', notes: '' });
  const [source, setSource] = useState('');
  const [other, setOther] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const field = (k: keyof typeof v) => ({ value: v[k], onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setV((x) => ({ ...x, [k]: e.target.value })) });

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true); setError('');
    try {
      const made = await runAction(addLead, { ...v, source: source === 'other' ? other : source });
      onAdded(made.contactId, made.dealId);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not add the lead');
      setSaving(false);
    }
  }

  return (
    <>
      <div className={s.backdrop} onClick={onClose} style={{ zIndex: 60 }} />
      <form className={s.modal} style={{ zIndex: 61 }} role="dialog" aria-modal="true" aria-labelledby="add-lead-title" onSubmit={submit}>
        <h2 id="add-lead-title" className={s.modalTitle}>Add Lead</h2>
        <div className={s.formGrid}>
          <label><span className={s.miniLabel}>Business</span><input className={p.input} autoFocus {...field('company')} /></label>
          <label><span className={s.miniLabel}>Name</span><input className={p.input} required={!v.company.trim()} {...field('name')} /></label>
          <label className={source === 'other' ? undefined : s.full}>
            <span className={s.miniLabel}>Source (required)</span>
            <select className={p.select} required value={source} onChange={(e) => setSource(e.target.value)}>
              <option value="">Where did they come from?</option>
              {SOURCES.map((x) => <option key={x}>{x}</option>)}
              <option value="other">Something else…</option>
            </select>
          </label>
          {source === 'other' && <label><span className={s.miniLabel}>Which?</span><input className={p.input} required maxLength={60} value={other} onChange={(e) => setOther(e.target.value)} /></label>}
          <label><span className={s.miniLabel}>Email</span><input className={p.input} type="email" {...field('email')} /></label>
          <label><span className={s.miniLabel}>Phone</span><input className={p.input} type="tel" {...field('phone')} /></label>
          <label className={s.full}><span className={s.miniLabel}>Instagram</span><input className={p.input} placeholder="@handle" {...field('instagram')} /></label>
          <label className={s.full}><span className={s.miniLabel}>Notes</span><textarea className={p.input} rows={3} {...field('notes')} /></label>
        </div>
        {error && <p className={s.error} role="alert">{error}</p>}
        <div className={s.modalActions}>
          <button type="button" className={p.btn} onClick={onClose}>Cancel</button>
          <button type="submit" className={`${p.btn} ${p.btnPrimary}`} disabled={saving}>{saving ? 'Adding…' : 'Add Lead'}</button>
        </div>
      </form>
    </>
  );
}
