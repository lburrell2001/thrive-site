'use client';

// Projects: every client project in one list, each opening its Project page
// (work log, checklist, money, what the client sent, the completion summary).
// Active ones first by when they were last worked on; Finished and Archived
// in their own tabs.

import { QuestionnairesView } from '../questionnaires/QuestionnairesView';
import { useEffect, useMemo, useState } from 'react';
import w from '../crm/workspace.module.css';
import p from '../proposals/proposals.module.css';
import k from './work.module.css';
import { apiGet } from '../proposals/adminApi';
import { WorkLine, type WorkRow } from './WorkLine';
import { hoursText } from '@/lib/workLog';

type View = 'active' | 'finished' | 'archived';

export default function ProjectsPage() {
  const [rows, setRows] = useState<WorkRow[] | null>(null);
  const [error, setError] = useState('');
  // ?tab=questionnaires opens the questionnaires (merged in 2026-12-16).
  const [view, setViewState] = useState<View | 'questionnaires'>(() =>
    typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('tab') === 'questionnaires' ? 'questionnaires' : 'active');
  function setView(v: View | 'questionnaires') {
    setViewState(v);
    const url = new URL(window.location.href);
    if (v === 'questionnaires') url.searchParams.set('tab', v); else url.searchParams.delete('tab');
    window.history.replaceState(null, '', url);
  }
  const [q, setQ] = useState('');
  // A week ago (Dallas days), set once on arrival.
  const [weekAgo] = useState(() => new Date(Date.now() - 7 * 86_400_000).toISOString().slice(0, 10));

  useEffect(() => {
    apiGet<{ ready: boolean; projects: WorkRow[] }>('/api/work')
      .then((d) => setRows(d.projects))
      .catch((e) => setError(e instanceof Error ? e.message : 'Could not load'));
  }, []);

  const groups = useMemo(() => {
    const all = rows ?? [];
    return {
      active: all.filter((r) => !r.completed_at && !r.archived),
      finished: all.filter((r) => !!r.completed_at),
      archived: all.filter((r) => r.archived && !r.completed_at),
    };
  }, [rows]);

  const needle = q.trim().toLowerCase();
  const shown = (view === 'questionnaires' ? [] : groups[view]).filter((r) => !needle || `${r.name} ${r.client}`.toLowerCase().includes(needle));
  const active = groups.active;
  const quiet = active.filter((r) => r.in_work && (!r.last_worked_on || r.last_worked_on < weekAgo)).length;
  const ready = active.filter((r) => r.progress >= 100).length;
  const logged = active.reduce((s, r) => s + (r.minutes ?? 0), 0);

  return (
    <div className={w.page}>
      <div className={w.head}>
        <div>
          <h1 className={w.title}>Projects</h1>
          <p className={w.sub}>Every client project. Open one to log the day’s work, move the client’s progress bar, see what’s billed and what they sent, and send the completion summary.</p>
        </div>
      </div>

      {rows && view !== 'questionnaires' && (
        <div className={w.statRow}>
          <div className={w.stat}><p className={w.statLabel}>Active</p><p className={w.statValue}>{active.length}</p></div>
          <div className={w.stat}><p className={w.statLabel}>Logged on active</p><p className={w.statValue}>{logged ? hoursText(logged) : '0'}</p></div>
          <div className={w.stat}><p className={w.statLabel}>Quiet a week+</p><p className={w.statValue}>{quiet}</p><p className={w.statNote}>Under way, nothing logged in 7 days</p></div>
          <div className={w.stat}><p className={w.statLabel}>Ready to finish</p><p className={w.statValue}>{ready}</p><p className={w.statNote}>At 100%</p></div>
        </div>
      )}

      <div className={k.listTools}>
        <div className={w.tabs} role="tablist" aria-label="Projects">
          {(['active', 'finished', 'archived'] as View[]).map((v) => (
            <button key={v} type="button" role="tab" aria-selected={view === v} className={`${w.tab} ${view === v ? w.tabOn : ''}`} onClick={() => setView(v)}>
              {v === 'active' ? 'Active' : v === 'finished' ? 'Finished' : 'Archived'}{rows ? ` · ${groups[v].length}` : ''}
            </button>
          ))}
          <button type="button" role="tab" aria-selected={view === 'questionnaires'} className={`${w.tab} ${view === 'questionnaires' ? w.tabOn : ''}`} onClick={() => setView('questionnaires')}>
            Questionnaires
          </button>
        </div>
        {view !== 'questionnaires' && <input className={p.input} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search projects or clients" aria-label="Search projects" />}
      </div>

      {view === 'questionnaires' ? <QuestionnairesView /> : <>

      {error && <p className={k.error}>{error}</p>}
      {rows === null && !error && <p className={w.muted}>Loading…</p>}
      {rows && shown.length === 0 && (
        <div className={w.empty}>
          {needle ? `No project matches “${q}”.` : view === 'active' ? 'No active projects. Add one from a client’s profile, or they appear when a deal reaches Quote sent.' : `No ${view} projects.`}
        </div>
      )}
      {shown.length > 0 && <div className={k.list}>{shown.map((r) => <WorkLine key={r.id} row={r} />)}</div>}
      </>}
    </div>
  );
}
