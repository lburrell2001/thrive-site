'use client';

// A new piece of work: with someone already in the CRM, or with a new
// contact created at the same time. "Add to Clients with a project" (on by
// default) also makes them a portal client with a project named after the
// deal (POST /api/crm/deals/[id]/project; nothing is sent to them).

import { useEffect, useMemo, useState } from 'react';
import p from '../proposals/proposals.module.css';
import s from './crm.module.css';
import { apiSend, formatMoneyCents } from '../proposals/adminApi';
import { CRM_STAGES, STAGE_LABEL, type CrmContact, type CrmContactRow, type CrmDeal, type CrmStage } from '@/types/crm';
import { parseDollars } from './shared';
import { FitForm } from './FitScore';
import { useCrm } from './CrmContext';
import { emptyFit, fitComplete } from '@/lib/fitScore';

export function NewDealDialog({ contacts, presetContactId, onClose, onCreated }: {
  contacts: CrmContactRow[];
  /** Start with this contact chosen, e.g. "New deal" from their drawer. */
  presetContactId?: string;
  onClose: () => void;
  /** `client`: they were added to Clients with a project, so open their portal setup. */
  onCreated: (contactId: string, dealId: string | null, client?: boolean) => void;
}) {
  const [mode, setMode] = useState<'existing' | 'new'>(presetContactId || contacts.length ? 'existing' : 'new');
  const [contactId, setContactId] = useState(presetContactId ?? '');
  const [filter, setFilter] = useState('');

  const [name, setName] = useState('');
  const [company, setCompany] = useState('');
  const [jobTitle, setJobTitle] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [source, setSource] = useState('referral');

  // Someone new is scored as they're added; an existing contact who isn't gets the dialog.
  const { fitOn } = useCrm();
  const [fit, setFit] = useState(emptyFit);

  const [title, setTitle] = useState('');
  const [stage, setStage] = useState<CrmStage>('lead');
  const [value, setValue] = useState('');
  // A monthly retainer: price × months (the database totals the value).
  const [retainer, setRetainer] = useState(false);
  const [months, setMonths] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [addToClients, setAddToClients] = useState(true);
  // The deal went in but the Clients step didn't: say why, then close on Done.
  const [doneWith, setDoneWith] = useState<{ contactId: string; dealId: string | null } | null>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const matches = useMemo(() => {
    const q = filter.trim().toLowerCase();
    return contacts
      .filter((c) => !q || [c.name, c.company, c.email].some((v) => v?.toLowerCase().includes(q)))
      .slice(0, 50);
  }, [contacts, filter]);

  const preset = contacts.find((c) => c.id === presetContactId);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const value_cents = parseDollars(value);
    if (value_cents === undefined) { setError(retainer ? 'Enter the monthly price as a number, e.g. 2000' : 'Enter the value as a number, e.g. 2500'); return; }
    const term = months.trim() ? Number(months) : null;
    if (retainer && term !== null && (!Number.isInteger(term) || term < 1 || term > 120)) { setError('Months: a whole number from 1 to 120'); return; }
    if (retainer && value_cents === null) { setError('Enter the monthly price'); return; }
    if (mode === 'existing' && !contactId) { setError('Choose who the deal is with'); return; }
    if (addToClients && mode === 'new' && !preset && !email.trim()) { setError('Add their email (it’s their portal login), or turn off Add to Clients'); return; }
    const needsFit = fitOn && mode === 'new';
    if (needsFit && !fitComplete(fit)) { setError('Answer all six fit questions'); return; }
    setSaving(true); setError('');
    const deal = retainer
      ? { title: title.trim(), stage, monthly_cents: value_cents, term_months: term }
      : { title: title.trim(), stage, value_cents };
    try {
      let made: { contactId: string; dealId: string | null };
      if (mode === 'existing') {
        const created = await apiSend<CrmDeal>('/api/crm/deals', 'POST', { contact_id: contactId, ...deal });
        made = { contactId, dealId: created.id };
      } else {
        const created = await apiSend<{ contact: CrmContact; deal_id: string | null }>('/api/crm/contacts', 'POST', {
          name, company, job_title: jobTitle.trim() || undefined, email, phone, source: source.trim() || 'manual', deal, ...(needsFit ? { fit } : {}),
        });
        made = { contactId: created.contact.id, dealId: created.deal_id };
      }
      if (addToClients && made.dealId) {
        try {
          await apiSend(`/api/crm/deals/${made.dealId}/project`, 'POST');
        } catch (err) {
          setError(`The deal is in, but they weren’t added to Clients: ${err instanceof Error ? err.message : 'something went wrong'}`);
          setDoneWith(made);
          setSaving(false);
          return;
        }
      }
      onCreated(made.contactId, made.dealId, Boolean(addToClients && made.dealId));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not add deal');
      setSaving(false);
    }
  }

  return (
    <>
      <div className={s.backdrop} onClick={onClose} style={{ zIndex: 60 }} />
      <form className={s.modal} style={{ zIndex: 61 }} role="dialog" aria-modal="true" aria-labelledby="new-deal-title" onSubmit={submit}>
        <h2 id="new-deal-title" className={s.modalTitle}>
          New deal{preset ? ` with ${preset.name || preset.email}` : ''}
        </h2>

        {!preset && (
          <div className={p.filters} role="tablist" aria-label="Who is it with?">
            <button type="button" role="tab" aria-selected={mode === 'existing'} className={`${p.filterChip} ${mode === 'existing' ? p.filterChipOn : ''}`} onClick={() => setMode('existing')} disabled={!contacts.length}>
              Existing contact
            </button>
            <button type="button" role="tab" aria-selected={mode === 'new'} className={`${p.filterChip} ${mode === 'new' ? p.filterChipOn : ''}`} onClick={() => setMode('new')}>
              New contact
            </button>
          </div>
        )}

        <div className={s.formGrid}>
          {!preset && mode === 'existing' && (
            <>
              <label className={s.full}>
                <span className={s.miniLabel}>Find contact</span>
                <input className={p.input} type="search" value={filter} onChange={(e) => setFilter(e.target.value)} placeholder="Name, company or email" autoFocus />
              </label>
              <label className={s.full}>
                <span className={s.miniLabel}>Contact</span>
                <select className={p.select} value={contactId} onChange={(e) => setContactId(e.target.value)} required size={Math.min(6, Math.max(2, matches.length))}>
                  {matches.map((c) => (
                    <option key={c.id} value={c.id}>
                      {[c.name || c.email, c.company].filter(Boolean).join(' · ')}{c.open_deals ? ` (${c.open_deals} open)` : ''}
                    </option>
                  ))}
                </select>
              </label>
            </>
          )}

          {!preset && mode === 'new' && (
            <>
              <label className={s.full}>
                <span className={s.miniLabel}>Name</span>
                <input className={p.input} value={name} onChange={(e) => setName(e.target.value)} required autoFocus />
              </label>
              <label>
                <span className={s.miniLabel}>Company</span>
                <input className={p.input} value={company} onChange={(e) => setCompany(e.target.value)} />
              </label>
              <label>
                <span className={s.miniLabel}>Role</span>
                <input className={p.input} value={jobTitle} onChange={(e) => setJobTitle(e.target.value)} placeholder="Owner" />
              </label>
              <label>
                <span className={s.miniLabel}>Source</span>
                <input className={p.input} value={source} onChange={(e) => setSource(e.target.value)} placeholder="referral, event, instagram…" />
              </label>
              <label>
                <span className={s.miniLabel}>Email</span>
                <input className={p.input} type="email" value={email} onChange={(e) => setEmail(e.target.value)} />
              </label>
              <label>
                <span className={s.miniLabel}>Phone</span>
                <input className={p.input} type="tel" value={phone} onChange={(e) => setPhone(e.target.value)} />
              </label>
            </>
          )}

          <label className={s.full}>
            <span className={s.miniLabel}>What is the work?</span>
            <input className={p.input} value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Brand refresh, new website, monthly social…" required autoFocus={Boolean(preset)} />
          </label>
          <label>
            <span className={s.miniLabel}>Stage</span>
            <select className={p.select} value={stage} onChange={(e) => setStage(e.target.value as CrmStage)}>
              {CRM_STAGES.map((st) => <option key={st} value={st}>{STAGE_LABEL[st]}</option>)}
            </select>
          </label>
          <div>
            <span className={s.miniLabel}>Billing</span>
            <div className={p.filters} role="group" aria-label="Billing" style={{ margin: 0 }}>
              <button type="button" aria-pressed={!retainer} className={`${p.filterChip} ${!retainer ? p.filterChipOn : ''}`} onClick={() => setRetainer(false)}>One-off</button>
              <button type="button" aria-pressed={retainer} className={`${p.filterChip} ${retainer ? p.filterChipOn : ''}`} onClick={() => setRetainer(true)}>Monthly retainer</button>
            </div>
          </div>
          <label>
            <span className={s.miniLabel}>{retainer ? 'Per month ($)' : 'Estimated value ($)'}</span>
            <input className={p.input} inputMode="decimal" value={value} onChange={(e) => setValue(e.target.value)} placeholder={retainer ? '2000' : '0'} />
          </label>
          {retainer && (
            <label>
              <span className={s.miniLabel}>Months{months && value && parseDollars(value) && Number(months) > 0 ? ` · ${formatMoneyCents((parseDollars(value) ?? 0) * Number(months))} total` : ''}</span>
              <input className={p.input} inputMode="numeric" value={months} onChange={(e) => setMonths(e.target.value)} placeholder="6" />
            </label>
          )}
        </div>

        <label className={s.addClient}>
          <input type="checkbox" checked={addToClients} onChange={(e) => setAddToClients(e.target.checked)} disabled={!!doneWith} />
          <span>
            <strong>Add to Clients with a project{title.trim() ? ` called “${title.trim()}”` : ''}</strong>
            <small>Gives them a portal login (nothing is sent to them) and a project named after this deal.</small>
          </span>
        </label>

        {fitOn && !preset && mode === 'new' && !doneWith && (
          <div style={{ marginTop: 18 }}>
            <h3 className={s.sectionTitle} style={{ marginBottom: 12 }}>Are They a Fit?</h3>
            <FitForm value={fit} onChange={setFit} />
          </div>
        )}

        {error && <p className={s.error}>{error}</p>}
        <div className={s.modalActions}>
          {doneWith ? (
            <button type="button" className={`${p.btn} ${p.btnPrimary}`} onClick={() => onCreated(doneWith.contactId, doneWith.dealId)}>Done</button>
          ) : (
            <>
              <button type="button" className={p.btn} onClick={onClose}>Cancel</button>
              <button type="submit" className={`${p.btn} ${p.btnPrimary}`} disabled={saving || !title.trim() || (mode === 'new' && !preset && !name.trim())}>
                {saving ? 'Adding…' : 'Add deal'}
              </button>
            </>
          )}
        </div>
      </form>
    </>
  );
}
