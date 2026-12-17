'use client';

// The list of clients with content (094): who sent something new, whose posts
// came back. Used by /admin/content and the phone app (/admin/content/app).

import { useEffect, useState } from 'react';
import Link from 'next/link';
import w from '../crm/workspace.module.css';
import p from '../proposals/proposals.module.css';
import { apiGet } from '../proposals/adminApi';
import { useCrm } from '../crm/CrmContext';
import type { ContentClientSummary } from '@/lib/clientContentRepo';
import { OneDriveOff } from './ContentClient';

const when = (d: string) => new Date(d).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });

export default function ContentOverview({ base = '/admin/content', app = false }: { base?: string; app?: boolean }) {
  const { version } = useCrm();
  const [data, setData] = useState<{ ready: boolean; clients: ContentClientSummary[]; missing?: boolean } | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    apiGet<{ ready: boolean; clients: ContentClientSummary[]; missing?: boolean }>('/api/admin/content')
      .then((d) => { setData(d); setError(''); })
      .catch((e) => setError(e instanceof Error ? e.message : 'Could not load'));
  }, [version]);

  const fresh = data?.clients.reduce((n, c) => n + c.new_count, 0) ?? 0;
  const approved = data?.clients.reduce((n, c) => n + c.approved, 0) ?? 0;
  const changes = data?.clients.reduce((n, c) => n + c.changes, 0) ?? 0;
  const waiting = data?.clients.reduce((n, c) => n + c.waiting, 0) ?? 0;

  return (
    <div className={w.page}>
      <div className={w.head}>
        <div>
          <h1 className={w.title}>Client content</h1>
          <p className={w.sub}>Videos and photos clients send from their phones land in your OneDrive → Thrive Content. Edit from there, export into the client’s Edited folder, and send the post for approval here.</p>
        </div>
        {!app && (
          <div className={w.headActions}>
            <a href="/admin/content/app" className={p.btn}>Open the phone app</a>
          </div>
        )}
      </div>

      {error && <p style={{ color: '#e50586' }}>{error}</p>}
      {data?.missing && <div className={w.card}><strong>Run migration 094 in Supabase first.</strong></div>}
      {data && !data.ready && !data.missing && <OneDriveOff />}

      {data && (
        <div className={w.statRow}>
          <div className={w.stat}><span className={w.statValue}>{fresh}</span><span className={w.statLabel}>New clips to watch</span></div>
          <div className={w.stat}><span className={w.statValue}>{changes}</span><span className={w.statLabel}>Changes asked</span></div>
          <div className={w.stat}><span className={w.statValue}>{approved}</span><span className={w.statLabel}>Approved, ready to post</span></div>
          <div className={w.stat}><span className={w.statValue}>{waiting}</span><span className={w.statLabel}>Waiting on clients</span></div>
        </div>
      )}

      {data && data.clients.length === 0 && !data.missing && (
        <div className={w.empty}>
          No social media clients yet. A client shows here once they have a social media project (from a social package on their estimate) or send content. They send it from <strong>Send Content</strong> in their portal.
        </div>
      )}

      {data && data.clients.length > 0 && (
        <div className={w.card} style={{ padding: 0 }}>
          {data.clients.map((c) => (
            <Link key={c.client_id} href={`${base}?client=${c.client_id}`} className={w.item} style={{ textDecoration: 'none', color: 'inherit' }}>
              <div className={w.itemMain}>
                <span className={w.itemTitle}>{c.name}{c.company ? <span className={w.muted}> · {c.company}</span> : null}</span>
                <span className={w.itemSub}>
                  {c.total ? `${c.total} sent` : 'Nothing sent yet'}
                  {c.last_upload ? ` · last ${when(c.last_upload)}` : ''}
                </span>
              </div>
              <span style={{ display: 'flex', gap: 6, flexWrap: 'wrap', justifyContent: 'flex-end' }}>
                {c.new_count > 0 && <span className={`${w.pill} ${w.pillLead}`}>{c.new_count} new</span>}
                {c.changes > 0 && <span className={w.pill} style={{ background: '#fd6100', color: '#0a0a0a' }}>{c.changes} changes asked</span>}
                {c.approved > 0 && <span className={w.pill} style={{ background: '#0cf574', color: '#0a0a0a' }}>{c.approved} approved</span>}
                {c.waiting > 0 && <span className={`${w.pill} ${w.pillMuted}`}>{c.waiting} waiting on them</span>}
              </span>
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}
