'use client';

// The fit score (src/lib/fitScore.ts): its badge, and the contact panel's
// breakdown with the link that asks someone to apply.

import p from '../proposals/proposals.module.css';
import s from './crm.module.css';
import f from './fit.module.css';
import { ASK, answerText, type ApplyAnswers } from '@/lib/application';
import { AUTO_NOS, FIT_OFFERS, FIT_SIGNALS, ROUTE_LABEL, fitRoute, fitTotal, type Fit } from '@/lib/fitScore';
import { SITE_URL } from '@/lib/seo';

/** "8 · Warm List", or "Not Scored". */
export function FitBadge({ fit }: { fit: Fit | null | undefined }) {
  if (!fit) return <span className={`${f.badge} ${f.none}`}>Not Scored</span>;
  const route = fitRoute(fit);
  return <span className={`${f.badge} ${f[route]}`}>{fitTotal(fit)}{fit.guesses.length ? '?' : ''} · {ROUTE_LABEL[route]}</span>;
}

export function FitSection({ contactId, fit, notify }: { contactId: string; fit: Fit | null; notify: (message: string, tone?: 'ok' | 'error') => void }) {
  const app = fit?.application;
  async function copy() {
    const link = `${SITE_URL}/apply?contact=${contactId}`;
    try { await navigator.clipboard.writeText(link); notify('Application link copied.'); } catch { notify(link); }
  }
  return (
    <section className={s.section}>
      <div className={s.sectionHead}>
        <h3 className={s.sectionTitle}>Fit Score</h3>
        <button type="button" className={`${p.btn} ${p.btnSmall}`} onClick={copy}>Copy Application Link</button>
      </div>
      {!fit ? <p className={f.text}>They haven’t applied yet. Send them their application link.</p> : (
        <div className={f.text}>
          <FitBadge fit={fit} />{fit.capped ? ' Capped at 3: under $800.' : ''}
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
          ) : <p>You scored this one yourself. If they apply, their answers replace it.</p>}
        </div>
      )}
    </section>
  );
}
