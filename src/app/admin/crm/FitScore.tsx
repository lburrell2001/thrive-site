'use client';

// Scoring someone against Thrive's fit filter (src/lib/fitScore.ts): the
// questions (inside any add form, or in a dialog for someone already here)
// and the badge that shows the result. No <form> of its own, so it can sit
// inside one.

import { useState } from 'react';
import p from '../proposals/proposals.module.css';
import w from './workspace.module.css';
import f from './fit.module.css';
import { apiSend } from '../proposals/adminApi';
import { AUTO_NOS, FIT_OFFERS, FIT_SIGNALS, ROUTE_LABEL, emptyFit, fitComplete, fitRoute, fitTotal, type Fit, type FitDraft, type FitSignal } from '@/lib/fitScore';
import type { CrmContact } from '@/types/crm';

const toggle = <T,>(list: T[], v: T) => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);

export function FitForm({ value, onChange }: { value: FitDraft; onChange: (v: FitDraft) => void }) {
  const left = FIT_SIGNALS.filter((x) => value.scores[x.key] === undefined).length;
  const route = fitRoute(value);
  const score = (key: FitSignal, n: number) => onChange({ ...value, scores: { ...value.scores, [key]: n } });
  return (
    <div className={f.form}>
      {FIT_SIGNALS.map((x) => (
        <div key={x.key} className={f.signal} role="group" aria-label={x.ask}>
          <p className={f.ask}>{x.ask}</p>
          <div className={f.row}>
            {(x.max === 2 ? ['No', 'Partly', 'Yes'] : ['No', 'Yes']).map((label, n) => (
              <button key={label} type="button" className={`${w.chip} ${value.scores[x.key] === n ? w.chipOn : ''}`} aria-pressed={value.scores[x.key] === n} onClick={() => score(x.key, n)}>
                {label} · {n}
              </button>
            ))}
            <label className={f.guess}>
              <input type="checkbox" checked={value.guesses.includes(x.key)} onChange={() => onChange({ ...value, guesses: toggle(value.guesses, x.key) })} />
              I’m guessing
            </label>
          </div>
        </div>
      ))}
      <div className={f.signal}>
        <p className={f.ask}>Any automatic no?</p>
        {AUTO_NOS.map((x) => (
          <label key={x.key} className={f.no}>
            <input type="checkbox" checked={value.auto_no.includes(x.key)} onChange={() => onChange({ ...value, auto_no: toggle(value.auto_no, x.key) })} />
            {x.label}
          </label>
        ))}
      </div>
      <div>
        <p className={f.ask}>Best fit for (optional)</p>
        <div className={f.row}>
          {FIT_OFFERS.map((x) => (
            <button key={x.key} type="button" className={`${w.chip} ${value.offer === x.key ? w.chipOn : ''}`} aria-pressed={value.offer === x.key} onClick={() => onChange({ ...value, offer: value.offer === x.key ? null : x.key })}>{x.label}</button>
          ))}
        </div>
      </div>
      <label>
        <span className={f.ask} style={{ display: 'block' }}>Note (optional)</span>
        <input className={p.input} value={value.note} maxLength={1000} onChange={(e) => onChange({ ...value, note: e.target.value })} placeholder="What to confirm, or why" />
      </label>
      <div className={f.total} aria-live="polite">
        <strong>{fitTotal(value)}/10</strong>
        <span>{left ? `${left} question${left === 1 ? '' : 's'} left` : value.auto_no.length ? 'Automatic no' : ''}</span>
        {!left && <span className={`${f.badge} ${f[route]}`}>{ROUTE_LABEL[route]}</span>}
      </div>
    </div>
  );
}

/** "8 · Warm List", or "Score" when there's none yet. Clickable with onClick. */
export function FitBadge({ fit, onClick }: { fit: Fit | null | undefined; onClick?: () => void }) {
  const route = fit ? fitRoute(fit) : null;
  const cls = `${f.badge} ${route ? f[route] : f.none}`;
  const guesses = fit?.guesses.map((g) => FIT_SIGNALS.find((x) => x.key === g)?.label).filter(Boolean).join(', ');
  const text = fit && route ? `${fitTotal(fit)}${fit.guesses.length ? '?' : ''} · ${ROUTE_LABEL[route]}` : onClick ? 'Score' : 'Not Scored';
  const title = guesses ? `To confirm: ${guesses}` : undefined;
  return onClick
    ? <button type="button" className={cls} title={title} onClick={(e) => { e.stopPropagation(); onClick(); }}>{text}</button>
    : <span className={cls} title={title}>{text}</span>;
}

export function FitDialog({ contact, required, onClose, onSaved }: {
  contact: { id: string; name?: string | null; company?: string | null; email?: string | null; fit?: Fit | null };
  /** Something was refused until they're scored. */
  required?: boolean;
  onClose: () => void;
  onSaved: (c: CrmContact) => void;
}) {
  const [draft, setDraft] = useState<FitDraft>(contact.fit ?? emptyFit());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function save() {
    setBusy(true); setError('');
    try {
      onSaved(await apiSend<CrmContact>(`/api/crm/contacts/${contact.id}/fit`, 'PUT', draft));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save');
      setBusy(false);
    }
  }
  return (
    <>
      <div className={w.paletteBack} style={{ zIndex: 80 }} onClick={() => !busy && onClose()} />
      <div className={w.dialog} style={{ zIndex: 81 }} role="dialog" aria-modal="true" aria-labelledby="fit-title">
        <h2 id="fit-title" className={w.dialogTitle}>Score {contact.name || contact.company || contact.email || 'them'}</h2>
        <p className={w.muted} style={{ fontSize: 13, margin: '0 0 16px' }}>
          {required ? 'They need a fit score before they can move forward. Once it’s saved, do that step again.' : '7 or more is the Warm List, 4 to 6 is Nurture, 3 or below is a Pass.'}
        </p>
        <FitForm value={draft} onChange={setDraft} />
        {error && <p style={{ color: '#c4046f', fontSize: 13 }}>{error}</p>}
        <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', marginTop: 16 }}>
          <button type="button" className={p.btn} onClick={onClose} disabled={busy}>Cancel</button>
          <button type="button" className={`${p.btn} ${p.btnPrimary}`} onClick={save} disabled={busy || !fitComplete(draft)}>{busy ? 'Saving…' : 'Save Score'}</button>
        </div>
      </div>
    </>
  );
}
