'use client';

// The pipeline: this week's numbers, then every lead and piece of work as a
// card, dragged from column to column. Prospects aren't here — they join as a New lead when they reply.

import { useEffect, useMemo, useState } from 'react';
import p from '../../proposals/proposals.module.css';
import s from '../crm.module.css';
import w from '../workspace.module.css';
import { formatDate, formatMoneyCents } from '../../proposals/adminApi';
import { LEAD_COLOR, LEAD_LABEL, LEAD_STAGES, MAGNET_LABEL, type LeadStage, type Magnet } from '@/lib/leadStages';
import type { LeadCard, Pipeline, WeekNumbers } from '@/lib/leadPipeline';
import type { CrmStage } from '@/types/crm';
import { useCrm } from '../CrmContext';
import { NewDealDialog } from '../NewDealDialog';
import { runAction } from '../runAction';
import { AddLeadDialog } from './AddLeadDialog';
import { getPipeline, setLeadStage } from './actions';
import l from './pipeline.module.css';
import { avatarColor, initials, todayIso } from '../shared';
import { activeRetainers, isRetainer, retainerLabel, retainerProgress } from '@/lib/retainer';

/** Won and lost pile up forever; show the recent ones until asked. */
const CLOSED_LIMIT = 15;

const urlParam = (key: string) => (typeof window === 'undefined' ? null : new URLSearchParams(window.location.search).get(key));

const WEEK: [keyof WeekNumbers, string][] = [['leads', 'Leads'], ['fit', 'Fit leads (7+)'], ['applications', 'Applications'], ['calls', 'Calls'], ['signed', 'Signed']];
type Score = '' | 'high' | 'mid' | 'low' | 'none';
const band = (n: number | null): Score => (n === null ? 'none' : n >= 7 ? 'high' : n >= 4 ? 'mid' : 'low');

export default function PipelinePage() {
  const { openContact, version, refresh, contacts, notify: show } = useCrm();
  const [data, setData] = useState<Pipeline | null>(null);
  const [failed, setFailed] = useState('');
  const [search, setSearch] = useState('');
  const [magnet, setMagnet] = useState<'' | Magnet | 'none'>('');
  const [source, setSource] = useState('');
  const [score, setScore] = useState<Score>('');
  const [dueOnly, setDueOnly] = useState(false);
  // ⌘K "New deal" lands here with ?new=1.
  const [creating, setCreating] = useState(() => urlParam('new') === '1');
  const [adding, setAdding] = useState(false);
  const [dragId, setDragId] = useState<string | null>(null);
  const [overStage, setOverStage] = useState<LeadStage | null>(null);
  const [expanded, setExpanded] = useState<Partial<Record<LeadStage, boolean>>>({});
  const deals = data?.cards ?? null;

  useEffect(() => {
    let cancelled = false;
    runAction(getPipeline)
      .then((d) => { if (!cancelled) { setData(d); setFailed(''); } })
      .catch((error) => { if (!cancelled) setFailed(error instanceof Error ? error.message : 'Could not load the pipeline'); });
    return () => { cancelled = true; };
  }, [version]);

  const patchCard = (id: string, patch: Partial<LeadCard>) => setData((prev) => prev && { ...prev, cards: prev.cards.map((d) => (d.id === id ? { ...d, ...patch } : d)) });

  async function moveTo(id: string, stage: LeadStage) {
    const current = deals?.find((d) => d.id === id);
    if (!current || current.column === stage) return;
    const who = current.contact.company || current.contact.name || current.title;
    if (stage === 'no' && current.contact.portal_client_id && !window.confirm(`Move ${who} to No? Its project in their portal is archived and any recurring invoices for it stop.`)) return;
    // Optimistic: the card moves now, and moves back if the save fails.
    patchCard(id, { column: stage, quiet: false });
    try {
      await runAction(setLeadStage, id, stage);
      show(`${who} → ${LEAD_LABEL[stage]}`);
      refresh();
    } catch (error) {
      patchCard(id, { column: current.column, quiet: current.quiet });
      show(error instanceof Error ? error.message : 'Could not move the lead', 'error');
    }
  }

  const today = todayIso();
  const q = search.trim().toLowerCase();

  const visibleDeals = useMemo(() => (deals ?? []).filter((d) => {
    // Finished work (closed in the panel, or a retainer whose contract ran out) isn't pipeline.
    // Lost deals are closed too (066) but stay in the No column.
    if (d.closed_at && d.stage !== 'lost') return false;
    if (dueOnly && !(d.next_task_due && d.next_task_due <= today)) return false;
    if (magnet && (d.magnet ?? 'none') !== magnet) return false;
    if (source && d.lead_source.toLowerCase() !== source) return false;
    if (score && band(d.score) !== score) return false;
    if (!q) return true;
    return [d.title, d.contact.name, d.contact.company, d.contact.email, d.lead_source, ...d.contact.tags]
      .some((v) => v?.toLowerCase().includes(q));
  }), [deals, q, dueOnly, today, magnet, source, score]);
  const sourceNames = useMemo(() => [...new Map((deals ?? []).map((d) => [d.lead_source.toLowerCase(), d.lead_source])).entries()].sort((a, b) => a[1].localeCompare(b[1])), [deals]);
  const filtered = !!(q || dueOnly || magnet || source || score);

  const stats = useMemo(() => {
    const all = deals ?? [];
    const openStages: CrmStage[] = ['lead', 'contacted', 'proposal'];
    const pipeline = all.filter((d) => openStages.includes(d.stage)).reduce((sum, d) => sum + (d.value_cents ?? 0), 0);
    const month = today.slice(0, 7);
    const wonThisMonth = all
      .filter((d) => d.stage === 'won' && d.stage_changed_at.slice(0, 7) === month)
      .reduce((sum, d) => sum + (d.value_cents ?? 0), 0);
    // Tasks are per contact; count contacts, not every deal they have.
    const due = new Set(all.filter((d) => d.next_task_due && d.next_task_due <= today).map((d) => d.contact_id)).size;
    const unread = all.filter((d) => d.new_inquiries > 0).length;
    const retainers = activeRetainers(all, today);
    return { pipeline, wonThisMonth, due, unread, retainers };
  }, [deals, today]);

  const loaded = deals !== null;

  return (
    <div className={`${w.page} ${w.pageWide}`} style={{ paddingBottom: 24 }}>
      <div className={w.head}>
        <div>
          <h1 className={w.title}>Pipeline</h1>
          <p className={w.sub}>Drag a card to move it along. Click it to open the person.</p>
        </div>
        <div className={w.headActions}>
          <button type="button" className={p.btn} onClick={() => setCreating(true)}>New deal</button>
          <button type="button" className={`${p.btn} ${p.btnPrimary}`} onClick={() => setAdding(true)}>Add Lead</button>
        </div>
      </div>

      {data && !data.ready && <p className={l.warning}>The new columns need migration 087 in Supabase. Until then cards show where they are but can’t be moved.</p>}

      {data && (
        <>
          <div className={w.statRow} role="group" aria-label={`This week, from ${formatDate(data.weekOf)}`}>
            {WEEK.map(([key, label]) => (
              <div key={key} className={w.stat}>
                <p className={w.statLabel}>{label} this week</p>
                <p className={w.statValue}>{data.thisWeek[key]}</p>
                <p className={l.was}>{data.lastWeek[key]} last week</p>
              </div>
            ))}
          </div>

          <section className={l.sources}>
            <h2>By Source, Last 60 Days</h2>
            {data.sources.length ? (
              <table>
                <thead><tr><th scope="col">Source</th><th scope="col">Leads</th><th scope="col">Fit leads</th><th scope="col">Signed</th></tr></thead>
                <tbody>{data.sources.map((r) => <tr key={r.source}><td>{r.source}</td><td>{r.leads}</td><td>{r.fit}</td><td>{r.signed}</td></tr>)}</tbody>
              </table>
            ) : <p>No leads yet.</p>}
          </section>

          <p className={l.money}>
            <span>Open pipeline <strong>{formatMoneyCents(stats.pipeline)}</strong></span>
            <span>Won this month <strong>{formatMoneyCents(stats.wonThisMonth)}</strong></span>
            <span>Monthly retainers <strong>{formatMoneyCents(stats.retainers.monthlyCents)}/mo</strong></span>
            <span>Unread inquiries <strong>{stats.unread}</strong></span>
          </p>
        </>
      )}

      <div className={w.toolbar}>
        <input className={w.searchInput} type="search" placeholder="Search name or business…" value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Search leads" />
        <select className={`${p.select} ${l.select}`} value={magnet} onChange={(e) => setMagnet(e.target.value as typeof magnet)} aria-label="Free check">
          <option value="">Any check</option>
          <option value="brand">Brand Check</option>
          <option value="website">Website Check</option>
          <option value="none">No check</option>
        </select>
        <select className={`${p.select} ${l.select}`} value={source} onChange={(e) => setSource(e.target.value)} aria-label="Source">
          <option value="">Any source</option>
          {sourceNames.map(([key, label]) => <option key={key} value={key}>{label}</option>)}
        </select>
        <select className={`${p.select} ${l.select}`} value={score} onChange={(e) => setScore(e.target.value as Score)} aria-label="Fit score">
          <option value="">Any score</option>
          <option value="high">7 and up</option>
          <option value="mid">4 to 6</option>
          <option value="low">3 or below</option>
          <option value="none">Not scored</option>
        </select>
        <button type="button" className={`${w.chip} ${dueOnly ? w.chipOn : ''}`} aria-pressed={dueOnly} onClick={() => setDueOnly((v) => !v)}>Follow-ups due ({stats.due})</button>
        {filtered && <button type="button" className={w.chip} onClick={() => { setSearch(''); setMagnet(''); setSource(''); setScore(''); setDueOnly(false); }}>Clear</button>}
      </div>

      {failed && <p className={l.warning} role="alert">{failed}</p>}
      {!loaded ? (
        !failed && <p className={p.empty}>Loading…</p>
      ) : (
        <div className={`${s.board} ${l.board}`}>
          {LEAD_STAGES.map((stage) => {
            const cards = visibleDeals.filter((d) => d.column === stage);
            const closed = stage === 'signed' || stage === 'no';
            const shown = closed && !expanded[stage] ? cards.slice(0, CLOSED_LIMIT) : cards;
            const total = cards.reduce((sum, d) => sum + (d.value_cents ?? 0), 0);
            return (
              <section
                key={stage}
                className={`${s.column} ${overStage === stage ? s.columnOver : ''}`}
                aria-label={LEAD_LABEL[stage]}
                onDragOver={(e) => {
                  if (!dragId) return;
                  e.preventDefault();
                  e.dataTransfer.dropEffect = 'move';
                  if (overStage !== stage) setOverStage(stage);
                }}
                onDragLeave={(e) => {
                  if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOverStage(null);
                }}
                onDrop={(e) => {
                  e.preventDefault();
                  const id = e.dataTransfer.getData('text/plain') || dragId;
                  setOverStage(null);
                  setDragId(null);
                  if (id) void moveTo(id, stage);
                }}
              >
                <div className={s.columnHead}>
                  <h2 className={s.columnTitle}>
                    <span className={s.dot} style={{ background: LEAD_COLOR[stage] }} />
                    {LEAD_LABEL[stage]}
                    <span className={s.columnMeta}>{cards.length}</span>
                  </h2>
                  {total > 0 && <span className={s.columnMeta}>{formatMoneyCents(total)}</span>}
                </div>

                <div className={s.cards}>
                  {shown.map((d) => (
                    <DealCard
                      key={d.id}
                      deal={d}
                      today={today}
                      dragging={dragId === d.id}
                      onOpen={() => openContact(d.contact_id, d.id)}
                      onDragStart={(e) => {
                        e.dataTransfer.setData('text/plain', d.id);
                        e.dataTransfer.effectAllowed = 'move';
                        setDragId(d.id);
                      }}
                      onDragEnd={() => { setDragId(null); setOverStage(null); }}
                    />
                  ))}
                  {cards.length === 0 && (
                    <p className={s.columnMeta} style={{ padding: '8px 4px', margin: 0 }}>
                      {filtered ? 'No matches' : 'Nothing here'}
                    </p>
                  )}
                  {shown.length < cards.length && (
                    <button type="button" className={s.moreButton} onClick={() => setExpanded((x) => ({ ...x, [stage]: true }))}>
                      Show all {cards.length}
                    </button>
                  )}
                </div>
              </section>
            );
          })}
        </div>
      )}

      {adding && <AddLeadDialog onClose={() => setAdding(false)} onAdded={(contactId, dealId) => { setAdding(false); show('Lead added.'); refresh(); openContact(contactId, dealId); }} />}
      {creating && (
        <NewDealDialog
          contacts={contacts ?? []}
          onClose={() => setCreating(false)}
          onCreated={(contactId, dealId, client) => { setCreating(false); refresh(); openContact(contactId, dealId, client ? 'client' : null); }}
        />
      )}
    </div>
  );
}

/** The proposal on a deal card, in plain words. */
const PROPOSAL_CHIP: Record<string, string> = {
  draft: 'Proposal draft',
  sent: 'Proposal sent',
  viewed: 'Proposal viewed',
  signed: 'Approved',
  declined: 'Proposal declined',
};

function DealCard({ deal: d, today, dragging, onOpen, onDragStart, onDragEnd }: {
  deal: LeadCard;
  today: string;
  dragging: boolean;
  onOpen: () => void;
  onDragStart: (e: React.DragEvent) => void;
  onDragEnd: () => void;
}) {
  const late = d.next_task_due && d.next_task_due < today;
  const dueToday = d.next_task_due === today;
  const business = d.contact.company || d.contact.name || d.contact.email || 'Unnamed';
  const who = [d.contact.company ? d.contact.name : null, d.title].filter(Boolean).join(' · ');
  const progress = retainerProgress(d, today);
  return (
    <button
      type="button"
      className={`${s.card} ${dragging ? s.cardDragging : ''}`}
      draggable
      onDragStart={onDragStart}
      onDragEnd={onDragEnd}
      onClick={onOpen}
    >
      <p className={s.cardName}>
        {d.new_inquiries > 0 && <span className={s.newDot} title="Unread inquiry" aria-label="Unread inquiry" />}
        {business}
      </p>
      <div className={s.cardWho}>
        <span className={s.cardAvatar} style={{ background: avatarColor(d.contact.id) }} aria-hidden="true">{initials(d.contact.name, d.contact.email)}</span>
        <span className={s.cardSub} style={{ margin: 0 }}>{who}</span>
      </div>
      <div className={s.cardRow}>
        {d.score !== null && <span className={`${l.score} ${l[band(d.score)]}`} title="Fit score">{d.score}/10</span>}
        {d.magnet && <span className={`${l.badge} ${d.magnet === 'brand' ? l.brand : ''}`}>{MAGNET_LABEL[d.magnet]}</span>}
        {d.column === 'signed' && d.stage !== 'won' && <span className={s.chip}>Waiting on payment</span>}
        {isRetainer(d) ? (
          <span className={s.cardValue} title={d.value_cents ? `${formatMoneyCents(d.value_cents)} contract` : undefined}>{retainerLabel(d, formatMoneyCents)}</span>
        ) : d.value_cents != null && d.value_cents > 0 && (
          <span className={s.cardValue}>{formatMoneyCents(d.value_cents)}</span>
        )}
        {progress && (
          <span className={s.chip} style={progress.status === 'ended' ? { color: '#e50586' } : undefined}>
            {progress.status === 'active' ? `Month ${progress.month} of ${progress.term}` : progress.status === 'upcoming' ? `Starts ${formatDate(progress.startsOn)}` : 'Ended — renew?'}
          </span>
        )}
        {/* Its proposal at any stage — a draft on a Contacted deal is still this deal's proposal. */}
        {d.latest_proposal && (
          <span className={s.chip}>{PROPOSAL_CHIP[d.latest_proposal.status] ?? `Proposal ${d.latest_proposal.status}`}</span>
        )}
        {d.next_task_due ? (
          <span className={`${s.chip} ${late ? s.chipLate : dueToday ? s.chipDue : ''}`} title={d.next_task_title ?? undefined}>
            {late ? 'Overdue' : dueToday ? 'Due today' : `Due ${formatDate(d.next_task_due)}`}
          </span>
        ) : d.open_tasks > 0 ? (
          <span className={s.chip}>{d.open_tasks} task{d.open_tasks === 1 ? '' : 's'}</span>
        ) : null}
        {/* A portal login they've used reads "Client"; one never used reads "Sent" (unless the proposal already says it). */}
        {d.contact.portal_client_id && d.stage !== 'won' && (d.portal_signed_in
          ? <span className={s.chip}>Client</span>
          : !d.latest_proposal && <span className={s.chip}>Sent</span>)}
        {d.contact.tags.slice(0, 2).map((t) => <span key={t} className={s.chip}>{t}</span>)}
      </div>
      <p className={s.cardSub} style={{ marginTop: 6 }}>
        {d.lead_source} · <span className={d.quiet ? l.quiet : undefined}>
          {!d.contacted ? `No contact yet, ${d.days}d` : d.days === 0 ? 'Contacted today' : `${d.days} day${d.days === 1 ? '' : 's'} since contact`}
        </span>
      </p>
    </button>
  );
}
