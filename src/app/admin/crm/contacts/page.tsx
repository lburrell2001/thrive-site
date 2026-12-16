'use client';

// People: everyone — clients, leads, prospects and everyone else — in one
// searchable list (2026-12-16: Contacts and Clients merged; /admin/clients
// redirects to ?view=client; Prospects too on 2026-12-16 — ?view=prospect
// shows the outreach tools from ProspectsView, /admin/crm/prospects redirects). Click a row to open them; tick rows to move
// them between Leads and Prospects, or delete them. Clients = a won deal or a
// portal login. Prospects' outreach tools stay on the Prospects page.

import { ProspectsView } from './ProspectsView';
import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import p from '../../proposals/proposals.module.css';
import w from '../workspace.module.css';
import { formatMoneyCents } from '../../proposals/adminApi';
import { useCrm } from '../CrmContext';
import { apiGet } from '../../proposals/adminApi';
import { ClientPortal, NewClientForm, clientApi } from '../../clients/ClientPortal';
import type { CrmContactRow } from '@/types/crm';
import { runContactAction, type ContactAction } from '../contactActions';
import { FitBadge } from '../FitScore';
import { LIFECYCLE_LABEL, avatarColor, initials, lifecycleOf, timeAgo, type Lifecycle } from '../shared';

const FILTERS: { value: Lifecycle | 'all'; label: string }[] = [
  { value: 'all', label: 'Everyone' },
  { value: 'client', label: 'Clients' },
  { value: 'lead', label: 'Leads' },
  { value: 'prospect', label: 'Prospects' },
  { value: 'contact', label: 'Other' },
];

const COLUMNS = '24px minmax(0,1.6fr) 100px minmax(0,1fr) 110px 100px';

const PILL: Record<Lifecycle, string> = { client: w.pillClient, lead: w.pillLead, prospect: w.pillProspect, contact: w.pillContact };

const isClient = (c: CrmContactRow & { stage: Lifecycle }) => c.stage === 'client' || !!c.portal_client_id;
interface PortalClient { id: string; full_name: string; company_name: string; email?: string | null }

export default function ContactsPage() {
  const { contacts, openContact, notify, refresh, version } = useCrm();
  const [q, setQ] = useState('');
  const [filter, setFilter] = useState<Lifecycle | 'all'>(() => {
    if (typeof window === 'undefined') return 'all';
    const v = new URLSearchParams(window.location.search).get('view');
    return FILTERS.some((f) => f.value === v) ? (v as Lifecycle) : 'all';
  });
  const [adding, setAdding] = useState(false);
  // "Add prospects" opens the Prospects view with its add form.
  const [addProspects, setAddProspects] = useState(0);
  // Portal logins with no CRM contact (made before the CRM): listed under Clients, opened here.
  const [portalClients, setPortalClients] = useState<PortalClient[]>([]);
  const [orphan, setOrphan] = useState<string | null>(null);
  useEffect(() => {
    let cancelled = false;
    clientApi({ action: 'list_clients' }).then((r) => { if (!cancelled && !r.error) setPortalClients((r.data as PortalClient[]) ?? []); });
    return () => { cancelled = true; };
  }, [version]);

  function pick(f: Lifecycle | 'all') {
    setFilter(f);
    const url = new URL(window.location.href);
    if (f === 'all') url.searchParams.delete('view'); else url.searchParams.set('view', f);
    window.history.replaceState(null, '', url);
  }

  async function created(portalId: string) {
    setAdding(false);
    refresh();
    // The database links a new portal login to a contact; find it and open it.
    const list = await apiGet<CrmContactRow[]>('/api/crm/contacts').catch(() => []);
    const contact = list.find((c) => c.portal_client_id === portalId);
    if (contact) openContact(contact.id, null, 'client');
    else setOrphan(portalId);
    notify('Client created. They can sign in to the portal with their email.');
  }
  // A tag, such as where they were met ("Small Business Expo Nov 2026").
  const [tag, setTag] = useState('');
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);

  const withStage = useMemo(() => (contacts ?? []).map((c) => ({ ...c, stage: lifecycleOf(c) })), [contacts]);
  const counts = useMemo(() => {
    const m: Record<string, number> = { all: withStage.length };
    for (const c of withStage) if (c.stage !== 'client') m[c.stage] = (m[c.stage] ?? 0) + 1;
    m.client = withStage.filter(isClient).length;
    return m;
  }, [withStage]);

  const tags = useMemo(() => [...new Set(withStage.flatMap((c) => c.tags))].sort((a, b) => a.localeCompare(b)), [withStage]);

  const query = q.trim().toLowerCase();
  const linked = new Set((contacts ?? []).map((c) => c.portal_client_id).filter(Boolean));
  const orphans = contacts ? portalClients.filter((pc) => !linked.has(pc.id)
    && (!query || [pc.full_name, pc.company_name, pc.email].some((v) => v?.toLowerCase().includes(query)))) : [];
  const visible = withStage.filter((c) =>
    (filter === 'all' || (filter === 'client' ? isClient(c) : c.stage === filter))
    && (!tag || c.tags.includes(tag))
    && (!query || [c.name, c.company, c.job_title, c.email, c.phone, c.source, c.website, ...c.tags].some((v) => v?.toLowerCase().includes(query))),
  );

  // Only what's on screen can be acted on, so a hidden tick never surprises.
  const pickedShown = visible.filter((c) => picked.has(c.id));
  const allPicked = visible.length > 0 && pickedShown.length === visible.length;
  const toggle = (id: string) => setPicked((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });

  async function bulk(act: ContactAction) {
    const ids = pickedShown.map((c) => c.id);
    const who = ids.length === 1 ? (pickedShown[0].name || pickedShown[0].email || 'this contact') : `${ids.length} people`;
    setBusy(true);
    if (await runContactAction(act, ids, who, notify)) {
      setPicked(new Set());
      refresh();
    }
    setBusy(false);
  }

  return (
    <div className={w.page}>
      <div className={w.head}>
        <div>
          <h1 className={w.title}>People</h1>
          <p className={w.sub}>Everyone you’ve worked with, sold to or reached out to: one record per person, however they arrived. Open someone for their deals, projects, money and history in one place.</p>
        </div>
        <div className={w.headActions}>
          <button type="button" className={p.btn} onClick={() => { pick('prospect'); setAddProspects((n) => n + 1); }}>Add prospects</button>
          <button type="button" className={p.btn} onClick={() => setAdding((v) => !v)}>New client</button>
          <Link href="/admin/crm/pipeline?new=1" className={`${p.btn} ${p.btnPrimary}`}>New deal</Link>
        </div>
      </div>

      {adding && (
        <section className={w.card} style={{ marginBottom: 18 }}>
          <div className={w.cardHead}>
            <h2 className={w.cardTitle}>New client</h2>
            <button type="button" className={w.cardLink} onClick={() => setAdding(false)}>Cancel</button>
          </div>
          <div style={{ padding: 18 }}>
            <p className={w.muted} style={{ margin: '0 0 14px', fontSize: 13.5 }}>
              Creates their portal login. They sign in with a code sent to this email. If they’re already here, they’re linked by email.
            </p>
            <NewClientForm api={clientApi} onCreated={(id) => void created(id)} />
          </div>
        </section>
      )}

      {filter === 'prospect' ? (<>
        <div className={w.chips} role="group" aria-label="View" style={{ marginBottom: 14 }}>
          {FILTERS.map((f) => (
            <button key={f.value} type="button" className={`${w.chip} ${filter === f.value ? w.chipOn : ''}`} aria-pressed={filter === f.value} onClick={() => pick(f.value)}>
              {f.label} <span style={{ opacity: 0.6 }}>{counts[f.value] ?? 0}</span>
            </button>
          ))}
        </div>
        <ProspectsView addRequest={addProspects} />
      </>) : (<>
      <div className={w.toolbar}>
        <input className={w.searchInput} type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search name, company, email, tag…" aria-label="Search contacts" />
        <div className={w.chips} role="group" aria-label="Filter">
          {FILTERS.map((f) => (
            <button key={f.value} type="button" className={`${w.chip} ${filter === f.value ? w.chipOn : ''}`} aria-pressed={filter === f.value} onClick={() => pick(f.value)}>
              {f.label} <span style={{ opacity: 0.6 }}>{counts[f.value] ?? 0}</span>
            </button>
          ))}
        </div>
        {tags.length > 0 && (
          <select className={p.select} style={{ width: 'auto' }} value={tag} onChange={(e) => setTag(e.target.value)} aria-label="Tag">
            <option value="">All tags</option>
            {tags.map((t) => <option key={t} value={t}>{t} ({withStage.filter((c) => c.tags.includes(t)).length})</option>)}
          </select>
        )}
      </div>

      <div className={w.table}>
        <div className={`${w.row} ${w.rowHead}`} style={{ gridTemplateColumns: COLUMNS }}>
          <input type="checkbox" className={w.check} checked={allPicked} aria-label="Select all shown"
            onChange={() => setPicked((s) => { const n = new Set(s); visible.forEach((c) => (allPicked ? n.delete(c.id) : n.add(c.id))); return n; })} />
          <span>Person</span><span>Status</span><span className={w.hideSmall}>Deals</span><span className={w.hideSmall}>Newsletter</span><span className={w.hideSmall}>Last touch</span>
        </div>
        {contacts === null && <p className={w.empty}>Loading…</p>}
        {contacts && visible.length === 0 && <p className={w.empty}>{query || tag || filter !== 'all' ? 'No matches.' : 'No one yet.'}</p>}
        {visible.map((c) => (
          <div key={c.id} role="button" tabIndex={0} className={`${w.row} ${w.rowClick} ${picked.has(c.id) ? w.rowOn : ''}`} style={{ gridTemplateColumns: COLUMNS }}
            onClick={() => openContact(c.id, null, filter === 'client' && c.portal_client_id ? 'client' : null)}
            onKeyDown={(e) => { if (e.key === 'Enter' && e.target === e.currentTarget) openContact(c.id, null, filter === 'client' && c.portal_client_id ? 'client' : null); }}>
            <input type="checkbox" className={w.check} checked={picked.has(c.id)} aria-label={`Select ${c.name || c.email || 'contact'}`} onClick={(e) => e.stopPropagation()} onChange={() => toggle(c.id)} />
            <span className={w.who}>
              <span className={w.avatar} style={{ background: avatarColor(c.id) }}>{initials(c.name, c.email)}</span>
              <span className={w.whoText}>
                <span className={w.truncate} style={{ display: 'block', fontWeight: 600 }}>{c.name || c.email || 'Unnamed'}{c.job_title || c.company ? <span className={w.muted} style={{ fontWeight: 500 }}> · {[c.job_title, c.company].filter(Boolean).join(', ')}</span> : null}</span>
                <span className={`${w.truncate} ${w.muted}`} style={{ display: 'block', fontSize: 12.5 }}>{c.email || 'No email'}</span>
              </span>
            </span>
            <span><span className={`${w.pill} ${PILL[c.stage]}`}><span className={w.pillDot} />{LIFECYCLE_LABEL[c.stage]}</span>{c.fit && <span style={{ display: 'block', marginTop: 4 }}><FitBadge fit={c.fit} /></span>}</span>
            <span className={`${w.muted} ${w.hideSmall}`}>
              {c.open_deals ? `${c.open_deals} open` : c.deals ? `${c.deals} deal${c.deals === 1 ? '' : 's'}` : '—'}
              {c.won_value_cents ? ` · ${formatMoneyCents(c.won_value_cents)} won` : ''}
            </span>
            <span className={`${w.muted} ${w.hideSmall}`}>
              {c.newsletter_status === 'subscribed' ? 'Subscribed' : c.newsletter_status === 'pending' ? 'Unconfirmed' : c.newsletter_status === 'unsubscribed' ? 'Unsubscribed' : '—'}
            </span>
            <span className={`${w.muted} ${w.hideSmall}`}>{timeAgo(c.last_touch_at)}</span>
          </div>
        ))}
      </div>

      {filter === 'client' && orphans.length > 0 && (
        <section className={w.card} style={{ marginTop: 18 }}>
          <div className={w.cardHead}><h2 className={w.cardTitle}>Portal logins not linked to anyone here</h2></div>
          {orphans.map((pc) => (
            <button key={pc.id} type="button" className={w.item} onClick={() => setOrphan(pc.id)}>
              <span className={w.avatar} style={{ background: avatarColor(pc.id) }}>{initials(pc.full_name, pc.email)}</span>
              <span className={w.itemMain}>
                <span className={w.itemTitle}>{pc.full_name || pc.email}{pc.company_name ? <span className={w.muted} style={{ fontWeight: 500 }}> · {pc.company_name}</span> : null}</span>
                <span className={w.itemSub}>{pc.email}</span>
              </span>
            </button>
          ))}
        </section>
      )}
      {orphan && (
        <section style={{ marginTop: 18 }}>
          <div className={w.cardHead} style={{ padding: '0 0 10px', border: 0 }}>
            <h2 className={w.cardTitle}>{portalClients.find((c) => c.id === orphan)?.full_name ?? 'Client'}</h2>
            <button type="button" className={w.cardLink} onClick={() => setOrphan(null)}>Close</button>
          </div>
          <ClientPortal key={orphan} clientId={orphan} onDeleted={() => { setOrphan(null); refresh(); }} />
        </section>
      )}

      {pickedShown.length > 0 && (
        <div className={w.selectBar} role="region" aria-label="Selected contacts">
          <span>{pickedShown.length} selected</span>
          <button type="button" onClick={() => bulk({ action: 'move', to: 'lead' })} disabled={busy}>Move to Leads</button>
          <button type="button" onClick={() => bulk({ action: 'move', to: 'prospect' })} disabled={busy}>Move to Prospects</button>
          <button type="button" onClick={() => bulk({ action: 'delete' })} disabled={busy}>Delete</button>
          <button type="button" onClick={() => setPicked(new Set())} aria-label="Clear selection">✕</button>
        </div>
      )}
      </>)}
    </div>
  );
}
