'use client';

// One project row (Projects list): name, client, what needs doing, progress
// (the client's bar), hours and when it was last worked on.

import Link from 'next/link';
import w from '../crm/workspace.module.css';
import k from './work.module.css';
import { dayLabel, hoursText } from '@/lib/workLog';

export type WorkRow = {
  id: string; name: string; client_id: string; client: string; contact_id?: string | null; deal_id?: string | null;
  kind: string | null; status: string; progress: number;
  archived: boolean; completed_at: string | null; created_at: string; done: number; total: number;
  social: boolean; needs_start_stats: boolean; report_sent_at: string | null; paid_invoices?: number;
  minutes?: number; last_worked_on?: string | null; in_work?: boolean;
};

export function WorkLine({ row }: { row: WorkRow }) {
  const pct = row.progress;
  return (
    <Link href={`/admin/projects/${row.id}`} className={k.line}>
      <span className={k.lineMain}>
        <strong>{row.name}</strong>
        <span className={w.muted}>{row.client}{row.social ? ' · social media' : row.kind === 'care' ? ' · monthly' : ''}</span>
        {row.needs_start_stats && <span className={k.flag}>Add starting stats</span>}
        {!row.completed_at && !row.archived && pct >= 100 && <span className={k.flagGreen}>At 100% · send the summary</span>}
        {row.completed_at && <span className={k.flagDone}>Finished</span>}
        {row.completed_at && !row.report_sent_at && <span className={k.flagGreen}>Summary not sent</span>}
        {row.archived && !row.completed_at && <span className={k.flagDone}>Archived</span>}
        <span className={k.lineMeta}>
          {row.minutes ? `${hoursText(row.minutes)} logged` : 'Nothing logged'}
          {row.last_worked_on ? ` · last worked ${dayLabel(row.last_worked_on)}` : ''}
          {row.total ? ` · checklist ${row.done} of ${row.total}` : ''}
        </span>
      </span>
      {row.kind === 'care' ? <span /> : (
        <span className={k.lineProgress}>
          <span className={k.bar}><span style={{ width: `${pct}%` }} /></span>
          <span className={k.count}>{pct}%</span>
        </span>
      )}
    </Link>
  );
}
