'use client';

// The fit score (src/lib/fitScore.ts): its badge, and the contact panel's
// breakdown with the link that asks someone to apply.

import { useState } from 'react';
import p from '../proposals/proposals.module.css';
import s from './crm.module.css';
import f from './fit.module.css';
import { ASK, answerText, type ApplyAnswers } from '@/lib/application';
import { AUTO_NOS, FIT_OFFERS, FIT_SIGNALS, MANUAL_LABEL, fitRoute, fitTotal, ownScore, type Fit, type FitSignal } from '@/lib/fitScore';
import { scoreManually } from './fitActions';
import { runAction } from './runAction';
import { SITE_URL } from '@/lib/seo';

/** A chip: "8/10" (7+ magenta, 4–6 orange, 3 or below gray), or "Not scored". */
export function FitBadge({ fit }: { fit: Fit | null | undefined }) {
  if (!fit) return <span className={`${f.badge} ${f.none}`}>Not scored</span>;
  return <span className={`${f.badge} ${f[fitRoute(fit)]}`}>{fitTotal(fit)}/10</span>;
}

export function FitSection({ contactId, fit, onChange, notify }: { contactId: string; fit: Fit | null; onChange: () => Promise<void>; notify: (message: string, tone?: 'ok' | 'error') => void }) {
  const app = fit?.application;
  const mine = ownScore(fit);
  const [scoring, setScoring] = useState(false);
  async function copy() {
    const link = `${SITE_URL}/apply?contact=${contactId}`;
    try { await navigator.clipboard.writeText(link); notify('Application link copied.'); } catch { notify(link); }
  }
  return (
    <section className={s.section}>
      <div className={s.sectionHead}>
        <h3 className={s.sectionTitle}>Fit Score</h3>
        <span className={f.buttons}>
          <button type="button" className={`${p.btn} ${p.btnSmall}`} aria-expanded={scoring} onClick={() => setScoring((v) => !v)}>{mine ? 'Change Your Score' : 'Score Manually'}</button>
          <button type="button" className={`${p.btn} ${p.btnSmall}`} onClick={copy}>Copy Application Link</button>
        </span>
      </div>
      {scoring && <ManualScore contactId={contactId} mine={mine ?? null} applied={!!app} onDone={() => setScoring(false)} onChange={onChange} notify={notify} />}
      {!fit ? <p className={f.text}>They haven’t applied yet. Send them their application link, or score them yourself.</p> : (
        <div className={f.text}>
          <span className={`${f.badge} ${f[fitRoute(fit)]}`}>Fit {fitTotal(fit)}/10 · {app ? 'from their application' : 'scored by you'}</span>
          {fit.disqualified ? <p><strong>Disqualified:</strong> {fit.disqualified}</p> : fit.capped ? ' Capped at 3: under $800.' : ''}
          <p>{FIT_SIGNALS.map((x) => `${x.label} ${fit.scores[x.key]}${fit.guesses.includes(x.key) ? '?' : ''}/${x.max}`).join(' · ')}</p>
          {fit.auto_no.length > 0 && <p><strong>Automatic no:</strong> {AUTO_NOS.filter((x) => fit.auto_no.includes(x.key)).map((x) => x.label).join('; ')}</p>}
          {fit.offer && <p><strong>Best fit:</strong> {FIT_OFFERS.find((x) => x.key === fit.offer)?.label}</p>}
          {fit.note && <p>{fit.note}</p>}
          {app ? (
            <details>
              <summary>Their application, {new Date(app.at).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}</summary>
              {(Object.keys(ASK) as (keyof ApplyAnswers)[]).filter((k) => app.answers[k] !== undefined).map((k) => (
                <p key={k}><strong>{ASK[k]}</strong><br />{answerText(k, app.answers)}</p>
              ))}
            </details>
          ) : <p>If they apply, their score replaces this one.</p>}
          {app && mine && <p><strong>Your estimate: {fitTotal(mine)}</strong>{mine.disqualified ? ` · Disqualified: ${mine.disqualified}` : ''}</p>}
        </div>
      )}
    </section>
  );
}

/** Lauren's own score: six yes/no checks, and a way to rule someone out. */
function ManualScore({ contactId, mine, applied, onDone, onChange, notify }: {
  contactId: string;
  mine: ReturnType<typeof ownScore>;
  applied: boolean;
  onDone: () => void;
  onChange: () => Promise<void>;
  notify: (message: string, tone?: 'ok' | 'error') => void;
}) {
  const [yes, setYes] = useState<FitSignal[]>(() => FIT_SIGNALS.filter((x) => (mine?.scores[x.key] ?? 0) > 0).map((x) => x.key));
  const [out, setOut] = useState(mine?.disqualified !== undefined);
  const [reason, setReason] = useState(mine?.disqualified ?? '');
  const [saving, setSaving] = useState(false);
  const sum = FIT_SIGNALS.reduce((n, x) => n + (yes.includes(x.key) ? x.max : 0), 0);
  const total = out ? Math.min(sum, 3) : sum;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    try {
      await runAction(scoreManually, contactId, { yes, disqualified: out, reason: out ? reason : '' });
      await onChange();
      notify(applied ? `Your estimate saved: ${total}.` : `Scored ${total}/10.`);
      onDone();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Could not save the score', 'error');
      setSaving(false);
    }
  }

  return (
    <form className={f.manual} onSubmit={submit}>
      {FIT_SIGNALS.map((x) => (
        <label key={x.key}>
          <input type="checkbox" checked={yes.includes(x.key)} onChange={(e) => setYes((v) => (e.target.checked ? [...v, x.key] : v.filter((k) => k !== x.key)))} />
          <span>{MANUAL_LABEL[x.key]}</span><strong>{x.max}</strong>
        </label>
      ))}
      <label className={f.out}>
        <input type="checkbox" role="switch" checked={out} onChange={(e) => setOut(e.target.checked)} />
        <span>Disqualified (score stops at 3)</span>
      </label>
      {out && <input className={p.input} value={reason} onChange={(e) => setReason(e.target.value)} required maxLength={200} placeholder="Why?" aria-label="Why they’re disqualified" />}
      <div className={f.buttons}>
        <button type="submit" className={`${p.btn} ${p.btnSmall} ${p.btnPrimary}`} disabled={saving}>{saving ? 'Saving…' : `Save ${total}/10`}</button>
        <button type="button" className={`${p.btn} ${p.btnSmall}`} onClick={onDone}>Cancel</button>
      </div>
    </form>
  );
}
