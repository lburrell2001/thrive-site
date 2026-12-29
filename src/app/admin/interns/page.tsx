'use client';

// Interns (migration 097): everyone, with what they've been paid and whether
// their agreement is signed. They're kept out of People, emails and ⌘K records.

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import p from '../proposals/proposals.module.css';
import w from '../crm/workspace.module.css';
import s from './interns.module.css';
import { apiGet, apiSend, formatDate, formatMoneyCents } from '../proposals/adminApi';
import { ENGAGEMENT_LABEL, INTERN_STATUSES, INTERN_STATUS_LABEL, dallasDay, type InternRow, type InternStatus } from '@/lib/interns';
import { Dialog } from './Dialog';
import { InternForm } from './InternForm';

type View = InternStatus | 'all';

export default function InternsPage() {
  const router = useRouter();
  const [rows, setRows] = useState<InternRow[] | null>(null);
  const [error, setError] = useState('');
  const [view, setView] = useState<View>('active');
  const [q, setQ] = useState('');
  const [adding, setAdding] = useState(false);
  const close = useCallback(() => setAdding(false), []);

  useEffect(() => {
    let off = false;
    apiGet<InternRow[]>('/api/interns')
      .then((r) => { if (!off) setRows(r); })
      .catch((e) => { if (!off) setError(e instanceof Error ? e.message : 'Could not load'); });
    return () => { off = true; };
  }, []);

  const list = rows ?? [];
  const needle = q.trim().toLowerCase();
  const shown = list.filter((r) => (view === 'all' || r.status === view) && (!needle || `${r.name} ${r.role ?? ''} ${r.current_project ?? ''}`.toLowerCase().includes(needle)));
  const sum = (k: 'paid_cents' | 'pending_cents') => list.reduce((t, r) => t + r[k], 0);
  const noConsent = list.filter((r) => r.status === 'active' && r.consent_missing).length;

  return (
    <div className={w.page}>
      <div className={w.head}>
        <div>
          <h1 className={w.title}>Interns</h1>
          <p className={w.sub}>Their details, projects, what you’ve paid them and their signed agreements. Interns never show up in People or email lists.</p>
        </div>
        <div className={w.headActions}>
          <button type="button" className={`${p.btn} ${p.btnPrimary}`} disabled={!rows} onClick={() => setAdding(true)}>+ Add intern</button>
        </div>
      </div>

      {error && <p className={s.warn} role="alert">{error}</p>}
      {rows === null && !error && <p className={w.muted}>Loading…</p>}

      {rows && (
        <>
          <div className={w.statRow}>
            <div className={w.stat}><p className={w.statLabel}>Active</p><p className={w.statValue}>{list.filter((r) => r.status === 'active').length}</p></div>
            <div className={w.stat}><p className={w.statLabel}>Total paid</p><p className={w.statValue}>{formatMoneyCents(sum('paid_cents'))}</p></div>
            <div className={w.stat}><p className={w.statLabel}>Pending</p><p className={w.statValue}>{formatMoneyCents(sum('pending_cents'))}</p></div>
            <div className={w.stat}><p className={w.statLabel}>Missing consent</p><p className={w.statValue}>{noConsent}</p><p className={w.statNote}>Active, under 18, no signed consent</p></div>
          </div>

          <div className={w.toolbar}>
            <div className={w.tabs} role="tablist" aria-label="Interns" style={{ marginBottom: 0 }}>
              {([...INTERN_STATUSES, 'all'] as View[]).map((v) => (
                <button key={v} type="button" role="tab" aria-selected={view === v} className={`${w.tab} ${view === v ? w.tabOn : ''}`} onClick={() => setView(v)}>
                  {v === 'all' ? 'All' : INTERN_STATUS_LABEL[v]} · {v === 'all' ? list.length : list.filter((r) => r.status === v).length}
                </button>
              ))}
            </div>
            <input className={w.searchInput} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search by name, role or project" aria-label="Search interns" />
          </div>

          <div className={w.table}>
            {shown.length === 0 && <p className={w.empty}>{list.length === 0 ? 'No interns yet. Add your first one.' : needle ? 'Nobody matches that search.' : 'Nobody here.'}</p>}
            {shown.map((r) => (
              <Link key={r.id} href={`/admin/interns/${r.id}`} className={`${w.row} ${w.rowClick} ${s.list} ${s.link}`}>
                <span className={w.whoText}>
                  <span className={w.itemTitle}>{r.name}</span>
                  <span className={w.itemSub}>{[r.role, ENGAGEMENT_LABEL[r.engagement], r.engagement === 'ongoing' && r.start_date && `Started ${formatDate(r.start_date)}`].filter(Boolean).join(' · ')}</span>
                  {r.current_project && (
                    <span className={w.itemSub}>
                      {r.current_project}
                      {r.next_due && ` · ${r.next_due.name === r.current_project ? '' : `${r.next_due.name} `}${r.next_due.date < dallasDay() ? 'was due' : 'due'} ${formatDate(r.next_due.date)}`}
                    </span>
                  )}
                </span>
                <span className={s.hideSmall}><span className={`${w.pill} ${r.status === 'active' ? w.pillClient : w.pillMuted}`}>{INTERN_STATUS_LABEL[r.status]}</span></span>
                <span><strong>{formatMoneyCents(r.paid_cents)}</strong>{r.pending_cents > 0 && <span className={w.itemSub}>{formatMoneyCents(r.pending_cents)} pending</span>}</span>
                <span className={`${s.line} ${s.hideSmall}`}>
                  <span className={`${w.pill} ${r.agreement === 'signed' ? w.pillClient : r.agreement === 'ready' ? w.pillProspect : r.agreement === 'sent' ? w.pillBlue : w.pillMuted}`}>
                    {r.agreement === 'signed' ? 'Agreement signed' : r.agreement === 'ready' ? 'Your turn to sign' : r.agreement === 'sent' ? 'Agreement sent' : 'No agreement'}
                  </span>
                  {r.consent_missing && <span className={`${w.pill} ${w.pillProspect}`}>Consent missing</span>}
                </span>
              </Link>
            ))}
          </div>
        </>
      )}

      {adding && (
        <Dialog title="Add An Intern" onClose={close}>
          <InternForm onCancel={close} onSave={async (v) => { const r = await apiSend<{ id: string }>('/api/interns', 'POST', v); router.push(`/admin/interns/${r.id}`); }} />
        </Dialog>
      )}
    </div>
  );
}
