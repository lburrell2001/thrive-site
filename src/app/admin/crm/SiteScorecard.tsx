'use client';

// A Website Check lead's site at a glance, to talk through in a Loom.

import { useState } from 'react';
import p from '../proposals/proposals.module.css';
import { apiSend, formatDate } from '../proposals/adminApi';
import s from './crm.module.css';
import f from './fit.module.css';
import { GOALS, type SiteAudit } from '@/lib/websiteCheck';

const level = (v: number | null, good: (n: number) => boolean, ok: (n: number) => boolean) => (v === null ? f.unknown : good(v) ? f.good : ok(v) ? f.ok : f.bad);
const CHECKS = [
  ['contact', 'Phone, email or booking link up top'],
  ['title', 'Page title'],
  ['description', 'Search description'],
  ['viewport', 'Set up for phones'],
  ['https', 'Sends visitors to the secure site'],
  ['og_image', 'Picture when shared'],
] as const;

export function SiteScorecard({ contactId, check, onChange, notify }: {
  contactId: string;
  check: { created_at: string; audit: SiteAudit };
  onChange: () => Promise<unknown>;
  notify: (message: string, tone?: 'ok' | 'error') => void;
}) {
  const [busy, setBusy] = useState(false);
  const a = check.audit;
  const ps = a.pagespeed;

  async function rerun() {
    setBusy(true);
    try {
      await apiSend(`/api/crm/contacts/${contactId}/site-audit`, 'POST');
      await onChange();
      notify('Website checked.');
    } catch (e) {
      notify(e instanceof Error ? e.message : 'Could not check the site', 'error');
    }
    setBusy(false);
  }

  return (
    <section className={s.section}>
      <div className={s.sectionHead}>
        <h3 className={s.sectionTitle}>Website Check</h3>
        {a.url && <button type="button" className={`${p.btn} ${p.btnSmall}`} onClick={rerun} disabled={busy}>{busy ? 'Checking… about a minute' : 'Check Again'}</button>}
      </div>
      <div className={f.text}>
        Asked {formatDate(check.created_at)}
        {a.url ? <> · <a href={a.url} target="_blank" rel="noreferrer">{a.url.replace(/^https?:\/\//, '').replace(/\/$/, '')}</a></> : a.form.no_site ? ' · No website yet' : ' · No website given'}
        <p><strong>Wants:</strong> {GOALS[a.form.goal]}<br /><strong>Sells:</strong> {a.form.sells}{a.form.heard ? <><br /><strong>Found you:</strong> {a.form.heard}</> : null}</p>
      </div>
      {a.status === 'running' && <p className={f.text}><br />Checking their site. Reopen this in a minute; if it’s still here, press Check Again.</p>}
      {ps && (
        <div className={f.tiles}>
          {([['Speed', ps.performance], ['Accessibility', ps.accessibility], ['Search (SEO)', ps.seo], ['Best practices', ps.best_practices]] as const).map(([label, n]) => (
            <div key={label} className={`${f.tile} ${level(n, (x) => x >= 90, (x) => x >= 50)}`}><strong>{n ?? '—'}</strong>{label}</div>
          ))}
          <div className={`${f.tile} ${level(ps.lcp_ms, (x) => x <= 2500, (x) => x <= 4000)}`}><strong>{ps.lcp_ms === null ? '—' : `${(ps.lcp_ms / 1000).toFixed(1)}s`}</strong>Main content loads (LCP)</div>
          <div className={`${f.tile} ${level(ps.cls, (x) => x <= 0.1, (x) => x <= 0.25)}`}><strong>{ps.cls === null ? '—' : ps.cls.toFixed(2)}</strong>Page jumps around (CLS)</div>
        </div>
      )}
      {a.pagespeed_error && <p className={f.text}><br />Speed scores: {a.pagespeed_error}.</p>}
      {a.page && (
        <ul className={f.checks}>
          {CHECKS.map(([key, label]) => {
            const c = a.page![key];
            return (
              <li key={key}>
                <span className={`${f.mark} ${c.ok === null ? f.unknown : c.ok ? f.good : f.bad}`}>{c.ok === null ? 'Unclear' : c.ok ? 'Yes' : 'Missing'}</span>
                <span>{label}{c.detail && key !== 'viewport' && key !== 'og_image' ? <><br /><small>{c.detail}</small></> : null}</span>
              </li>
            );
          })}
        </ul>
      )}
      {a.page_error && <p className={f.text}><br />Homepage: {a.page_error}.</p>}
    </section>
  );
}
