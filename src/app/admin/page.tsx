'use client';

// Home: everything that needs Lauren today, in one place. Replies to answer
// first (the best signal there is), then follow-ups, new inquiries, calls,
// money waiting on her (signatures, unpaid invoices), deals gone quiet,
// reviews, and how the pipeline and the site are doing. Built from the same
// summary as the weekly digest (/api/dashboard) plus the CRM's Today feed.
// Clicking a person opens them in the contact panel, right here.

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import p from './proposals/proposals.module.css';
import w from './crm/workspace.module.css';
import h from './home.module.css';
import { apiGet, apiSend, formatDate, formatMoneyCents } from './proposals/adminApi';
import type { AcceptedWaiting } from '@/lib/acceptedPortal';
import type { PlanWaiting } from '@/lib/payOverTime';
import { useCrm } from './crm/CrmContext';
import { ReminderDialog } from './ReminderDialog';
import { MeetingLink } from './crm/MeetingLink';
import { STAGE_COLOR, avatarColor, initials, timeAgo } from './crm/shared';
import type { ReminderPreview, ReminderResult, ReminderTarget } from '@/lib/reminders';
import type { AdminSummary } from '@/types/adminSummary';
import type { WorkRow } from './projects/WorkLine';
import type { MonthlyHome } from '@/lib/monthlyPlans';
import { MonthlyDialog } from './clients/MonthlyDialog';
import { PlanActions } from './clients/PlanActions';
import { usd } from '@/lib/autopay';
import { PaletteView } from '@/components/palette/PaletteEditor';
import type { PaletteStatus, Swatch } from '@/lib/colorPalettes';
import type { ContentClientSummary } from '@/lib/clientContentRepo';
import { CRM_STAGES, STAGE_LABEL, type CrmToday } from '@/types/crm';

function greeting() {
  const h = Number(new Date().toLocaleString('en-US', { hour: 'numeric', hour12: false, timeZone: 'America/Chicago' }));
  return h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening';
}

function change(now: number, before: number) {
  if (!before) return null;
  const pct = Math.round(((now - before) / before) * 100);
  return pct === 0 ? 'same as last week' : `${pct > 0 ? '▲' : '▼'} ${Math.abs(pct)}% vs last week`;
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

interface Reminding { title: string; target: ReminderTarget }
interface WaitingQuestionnaire {
  id: string; client_id: string; client_name?: string; company_name?: string; title: string;
  status: 'not_started' | 'in_progress' | 'reopened' | 'submitted'; answered: number; total: number; assigned_at: string;
}

interface WaitingAssets {
  id: string; client_id: string; client_name: string | null; company_name: string | null; title: string;
  status: 'open' | 'submitted'; done: number; total: number; due_date: string | null; created_at: string; submitted_at: string | null;
}

interface WaitingPalette {
  id: string; client_id: string; client_name: string | null; company_name: string | null; title: string;
  kind: 'request' | 'proposal'; status: PaletteStatus; colors: Swatch[]; created_at: string; responded_at: string | null;
}

export default function AdminHome() {
  const { openContact, contacts, version, refresh, notify } = useCrm();
  const [summary, setSummary] = useState<AdminSummary | null>(null);
  const [today, setToday] = useState<CrmToday | null>(null);
  const [failed, setFailed] = useState('');
  const [reminding, setReminding] = useState<Reminding | null>(null);
  const [sendingDigest, setSendingDigest] = useState(false);
  const [waitingQs, setWaitingQs] = useState<WaitingQuestionnaire[]>([]);
  const [waitingAssets, setWaitingAssets] = useState<WaitingAssets[]>([]);
  const [waitingPalettes, setWaitingPalettes] = useState<WaitingPalette[]>([]);
  const [contentWaiting, setContentWaiting] = useState<ContentClientSummary[]>([]);
  const [work, setWork] = useState<WorkRow[]>([]);
  // Contracts waiting to be signed (078).
  const [unsigned, setUnsigned] = useState<{ id: string; title: string; client_name: string | null; email: string | null; crm_contact_id: string | null; sent_at: string; status: string; held_invoices: number }[]>([]);
  // New projects whose portal isn't set up yet (migration 057).
  const [setups, setSetups] = useState<{ project_id: string; project_name: string; client_id: string; client_name: string; contact_id: string | null; deal_id: string | null; created_at: string; steps: Record<string, boolean> }[]>([]);
  // Accepted estimates / signed proposals from clients with no portal yet (src/lib/acceptedPortal.ts).
  const [accepted, setAccepted] = useState<AcceptedWaiting[]>([]);
  const [settingUp, setSettingUp] = useState<string | null>(null);
  // Asked to pay over time (082): their plan to set up (src/lib/payOverTime.ts).
  const [plans, setPlans] = useState<PlanWaiting[]>([]);
  useEffect(() => {
    // Only new clients' first projects need it; for existing clients it's optional (their Client tab only).
    apiGet<{ setups: (typeof setups[number] & { required?: boolean })[]; accepted?: AcceptedWaiting[]; plans?: PlanWaiting[] }>('/api/portal-setup')
      .then((r) => { setSetups(r.setups.filter((x) => x.required !== false)); setAccepted(r.accepted ?? []); setPlans(r.plans ?? []); })
      .catch(() => { setSetups([]); setAccepted([]); setPlans([]); });
  }, [version]);
  // The text/email after an accept links to /admin#portal-accepted; the card loads late, so scroll once it's there.
  useEffect(() => {
    if (accepted.length && window.location.hash === '#portal-accepted') document.getElementById('portal-accepted')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }, [accepted.length]);
  async function setUpPortal(a: AcceptedWaiting) {
    const who = a.client_name || a.accepted_by || a.email || 'them';
    if (!confirm(`Set up ${who}'s client portal?\n\nThis makes their login and the "${a.title || a.estimate_number}" project, puts the ${a.from_proposal ? 'deposit ' : ''}invoice in it, and emails them that their portal is ready${a.email ? ` (${a.email})` : ''}.`)) return;
    setSettingUp(a.estimate_id);
    try {
      const r = await apiSend<{ invited: boolean; inviteError: string | null }>('/api/portal-setup', 'POST', { action: 'from_estimate', estimate_id: a.estimate_id });
      notify(r.invited ? `Portal set up — ${who} has been emailed` : `Portal and invoice made, but the email didn’t send: ${r.inviteError}`, r.invited ? 'ok' : 'error');
      refresh();
    } catch (e) {
      notify((e as Error).message, 'error');
    } finally {
      setSettingUp(null);
    }
  }

  // Monthly plans (105): launched websites with none yet, and offers waiting on an OK.
  const [monthly, setMonthly] = useState<MonthlyHome>({ offer: [], waiting: [] });
  const [moving, setMoving] = useState<{ contact: string; project: string } | null>(null);
  useEffect(() => {
    apiGet<MonthlyHome>('/api/admin/monthly').then(setMonthly).catch(() => setMonthly({ offer: [], waiting: [] }));
  }, [version]);
  const monthlyDone = (message: string, tone?: 'ok' | 'error') => { setMoving(null); notify(message, tone); refresh(); };

  // Work in progress (migration 052): open projects with a checklist.
  useEffect(() => {
    apiGet<{ projects: WorkRow[] }>('/api/work')
      .then((d) => setWork(d.projects.filter((r) => r.in_work !== false && !r.completed_at && !r.archived)))
      .catch(() => { /* not set up yet */ });
  }, []);

  // Questionnaires assigned but not submitted (empty until migration 046 is run).
  useEffect(() => {
    apiGet<{ assignments: WaitingQuestionnaire[] }>('/api/admin/questionnaires/assignments')
      .then((r) => setWaitingQs(r.assignments))
      .catch(() => setWaitingQs([]));
  }, [version]);

  // Files asked for (075): sent ones to check, open ones waiting on the client.
  useEffect(() => {
    apiGet<{ requests: WaitingAssets[] }>('/api/admin/asset-requests')
      .then((r) => setWaitingAssets(r.requests))
      .catch(() => setWaitingAssets([]));
  }, [version]);

  // Client content (094): new clips to watch, posts they approved or want changed.
  useEffect(() => {
    apiGet<{ clients: ContentClientSummary[] }>('/api/admin/content?waiting=1')
      .then((r) => setContentWaiting(r.clients))
      .catch(() => setContentWaiting([]));
  }, [version]);

  // Color palettes (088): answered ones to look at, open ones waiting on the client.
  useEffect(() => {
    apiGet<{ palettes: WaitingPalette[] }>('/api/admin/color-palettes')
      .then((r) => setWaitingPalettes(r.palettes))
      .catch(() => setWaitingPalettes([]));
  }, [version]);

  useEffect(() => {
    apiGet<{ contracts: typeof unsigned }>('/api/contracts')
      .then((r) => setUnsigned(r.contracts.filter((c) => c.status === 'sent')))
      .catch(() => setUnsigned([]));
  }, [version]);

  useEffect(() => {
    let cancelled = false;
    Promise.all([apiGet<AdminSummary>('/api/dashboard'), apiGet<CrmToday>('/api/crm/today')])
      .then(([s, t]) => { if (!cancelled) { setSummary(s); setToday(t); setFailed(''); } })
      .catch((e) => { if (!cancelled) setFailed(e instanceof Error ? e.message : 'Could not load'); });
    return () => { cancelled = true; };
  }, [version]);

  async function act(fn: () => Promise<unknown>, ok: string) {
    try { await fn(); notify(ok); refresh(); } catch (e) {
      notify(e instanceof Error ? e.message : 'Could not update', 'error');
    }
  }

  async function sendDigest() {
    setSendingDigest(true);
    try {
      const result = await apiSend<{ email: string; sms: string }>('/api/dashboard/digest', 'POST');
      notify(`Digest ${result.email === 'sent' ? 'emailed' : `email ${result.email}`}${result.sms === 'sent' ? ' and texted' : ''}.`);
    } catch (e) {
      notify(e instanceof Error ? e.message : 'Could not send the digest', 'error');
    }
    setSendingDigest(false);
  }

  const loadPreview = useCallback(
    () => apiSend<ReminderPreview>('/api/admin', 'POST', { action: 'reminder_preview', target: reminding?.target }),
    [reminding],
  );

  /** A portal client's contact panel when there is one, else their client page. */
  const portalContact = (clientId: string | null) => (clientId ? contacts?.find((c) => c.portal_client_id === clientId) ?? null : null);
  function openClient(clientId: string | null) {
    const contact = portalContact(clientId);
    if (contact) openContact(contact.id, null, 'client');
    else if (clientId) window.location.assign(`/admin/crm/contacts?view=client&client=${clientId}`);
  }

  const d = summary;
  const dueNow = d?.followUps.filter((t) => t.due_date <= d.today) ?? [];
  const upcoming = d?.followUps.filter((t) => t.due_date > d.today) ?? [];
  const overdue = dueNow.filter((t) => t.overdue).length;
  const replies = today?.replies ?? [];

  // Everything under "Needs you", in a line.
  const line = d && today ? [
    replies.length && plural(replies.length, 'reply', 'replies') + ' to answer',
    (d.callRequests?.length ?? 0) > 0 && plural(d.callRequests!.length, 'call request', 'call requests') + ' to answer',
    contentWaiting.length > 0 && plural(contentWaiting.length, 'client', 'clients') + ' with new content',
    dueNow.length && plural(dueNow.length, 'follow-up', 'follow-ups') + ' due',
    d.newInquiries.length && plural(d.newInquiries.length, 'new inquiry', 'new inquiries'),
    d.proposalsAwaiting.length && plural(d.proposalsAwaiting.length, 'proposal', 'proposals') + ' to be signed',
    unsigned.length && plural(unsigned.length, 'contract', 'contracts') + ' to be signed',
    d.unpaidInvoices.length && plural(d.unpaidInvoices.length, 'unpaid invoice', 'unpaid invoices') + (d.unpaidTotals.overdue_cents > 0 ? ` (${formatMoneyCents(d.unpaidTotals.overdue_cents)} overdue)` : ''),
    waitingQs.length && plural(waitingQs.length, 'questionnaire', 'questionnaires') + ' out',
    waitingAssets.some((a) => a.status === 'submitted') && plural(waitingAssets.filter((a) => a.status === 'submitted').length, 'file request', 'file requests') + ' sent back',
    monthly.waiting.some((x) => x.state === 'approved') && 'a monthly plan to finish setting up',
    monthly.offer.length && plural(monthly.offer.length, 'finished website', 'finished websites') + ' with no monthly plan',
    today.quiet.length && plural(today.quiet.length, 'deal', 'deals') + ' gone quiet',
    d.reviewCandidates.length && plural(d.reviewCandidates.length, 'review', 'reviews') + ' to ask for',
  ].filter(Boolean).join(' · ') || 'Nothing waiting on you. A good day to reach out to a few prospects.' : null;

  return (
    <div className={w.page}>
      {moving && <MonthlyDialog contactId={moving.contact} projectId={moving.project} onClose={() => setMoving(null)} onDone={monthlyDone} />}
      <div className={w.head}>
        <div>
          <h1 className={w.title}>{greeting()}, Lauren</h1>
          <p className={w.sub}>
            {new Date().toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', timeZone: 'America/Chicago' })}
            {line ? ` · ${line}` : failed ? ` · ${failed}` : ' · Loading…'}
          </p>
        </div>
        <div className={w.headActions}>
          <button type="button" className={p.btn} onClick={sendDigest} disabled={sendingDigest || !d}>
            {sendingDigest ? 'Sending…' : 'Email me the weekly digest'}
          </button>
          <Link href="/admin/crm/contacts?view=prospect&add=1" className={p.btn}>Add prospects</Link>
          <Link href="/admin/crm/emails" className={`${p.btn} ${p.btnPrimary}`}>Write an email</Link>
        </div>
      </div>

      {d && today && (() => {
        // What needs her, in order; only the ones with something in them show.
        const needs = [
          { id: 'replies', title: 'Replies', count: replies.length, hot: true },
          { id: 'pay-over-time', title: 'Pay over time — set up the plan', count: plans.length, hot: true, note: 'They accepted and chose to pay over time. Set the payments and send the invoice from the estimate.' },
          { id: 'portal-accepted', title: 'Accepted — set up their portal', count: accepted.length, hot: true, note: 'They said yes without a login. One click makes their portal, project and invoice, and emails them.' },
          { id: 'portal-setup', title: 'Set up the portal', count: setups.length, hot: true, note: 'New clients: invite, questionnaires, estimate or invoice, milestones' },
          { id: 'call-requests', title: 'Call requests', count: d.callRequests?.length ?? 0, hot: true, link: { href: '/admin/crm/calls', label: 'Calls' }, note: 'Approve to confirm it with them, or suggest another time' },
          { id: 'follow-ups', title: 'Follow-ups', count: d.followUps.length, hot: overdue > 0 },
          { id: 'inquiries', title: 'New inquiries', count: d.newInquiries.length, hot: true },
          { id: 'signatures', title: 'Waiting on a signature', count: d.proposalsAwaiting.length, link: { href: '/admin/crm/proposals', label: 'Proposals' } },
          { id: 'contracts', title: 'Contracts to sign', count: unsigned.length, link: { href: '/admin/contracts', label: 'Contracts' }, note: 'Pay stays locked until they sign' },
          { id: 'monthly-waiting', title: 'Monthly plans waiting on them', count: monthly.waiting.length, hot: monthly.waiting.some((x) => x.state === 'approved') },
          { id: 'monthly', title: 'Offer a monthly plan', count: monthly.offer.length, note: 'Finished websites with no care plan or retainer' },
          { id: 'invoices', title: 'Unpaid invoices', count: d.unpaidInvoices.length, hot: d.unpaidTotals.overdue_cents > 0, link: { href: '/admin/invoices', label: 'Invoices' } },
          { id: 'questionnaires', title: 'Questionnaires waiting', count: waitingQs.length, link: { href: '/admin/projects?tab=questionnaires', label: 'Questionnaires' } },
          { id: 'content', title: 'Client content', count: contentWaiting.length, hot: contentWaiting.some((x) => x.changes > 0 || x.approved > 0), link: { href: '/admin/content', label: 'Content' }, note: 'New videos and photos, and posts they approved or want changed' },
          { id: 'palettes', title: 'Color palettes', count: waitingPalettes.length, hot: waitingPalettes.some((x) => x.status !== 'open'), note: 'Answered ones first: approve theirs or send a new version' },
          { id: 'assets', title: 'Files requested', count: waitingAssets.length, hot: waitingAssets.some((a) => a.status === 'submitted'), note: 'Sent back ones first: check them and mark received' },
          { id: 'quiet', title: 'Gone quiet', count: today.quiet.length, note: 'Open deals, nothing in 2+ weeks' },
          { id: 'reviews', title: 'Reviews', count: d.reviewsToApprove.length + d.reviewCandidates.length, link: { href: '/admin/reviews', label: 'Reviews' } },
        ];
        const showing = needs.filter((n) => n.count > 0);
        const clear = needs.filter((n) => n.count === 0 && n.id !== 'replies');
        const maxStage = Math.max(1, ...CRM_STAGES.map((st) => d.pipeline.stages[st].value_cents ?? 0));
        const bodies: Record<string, React.ReactNode> = {
          replies: (<>
                {replies.map((r) => (
                  <div key={r.id} className={w.item} style={{ cursor: 'default' }}>
                    <span className={w.avatar} style={{ background: r.contact_id ? avatarColor(r.contact_id) : '#8a8a8a' }}>{initials(r.name)}</span>
                    <button type="button" className={w.itemMain} style={{ all: 'unset', flex: 1, minWidth: 0, cursor: r.contact_id ? 'pointer' : 'default' }} onClick={() => r.contact_id && openContact(r.contact_id)}>
                      <span className={w.itemTitle}>{r.name}{r.company ? <span className={w.muted} style={{ fontWeight: 500 }}> · {r.company}</span> : null}</span>
                      <span className={w.itemSub}>{r.subject || '(no subject)'}{!r.contact_id ? ' · not in the CRM' : ''}</span>
                      <span className={w.itemQuote}>{r.text || '(no text)'}</span>
                    </button>
                    <span style={{ display: 'grid', gap: 6, justifyItems: 'end' }}>
                      <span className={w.itemWhen}>{timeAgo(r.received_at)}</span>
                      <button type="button" className={`${p.btn} ${p.btnSmall}`} onClick={() => act(() => apiSend(`/api/crm/replies/${r.id}`, 'PATCH', { handled: true }), 'Marked done.')}>Done</button>
                    </span>
                  </div>
                ))}
                        </>),
          'follow-ups': (<>
              {[...dueNow, ...upcoming].map((t) => (
                <div key={t.id} className={w.item} style={{ cursor: 'default', alignItems: 'center' }}>
                  <input type="checkbox" className={w.check} aria-label={`Mark "${t.title}" done`} onChange={() => act(() => apiSend(`/api/crm/tasks/${t.id}`, 'PATCH', { completed: true }), 'Done.')} />
                  <button type="button" className={w.itemMain} style={{ all: 'unset', flex: 1, minWidth: 0, cursor: 'pointer' }} onClick={() => openContact(t.contact_id)}>
                    <span className={w.itemTitle}>{t.title}</span>
                    <span className={w.itemSub}>{t.contact_name}</span>
                  </button>
                  <span className={w.itemWhen} style={t.overdue ? { color: 'var(--a-danger)', fontWeight: 700 } : t.due_date === d.today ? { color: 'var(--a-accent)', fontWeight: 700 } : undefined}>
                    {t.overdue ? `Overdue · ${formatDate(t.due_date)}` : t.due_date === d.today ? 'Today' : formatDate(t.due_date)}
                  </span>
                  <button type="button" className={`${p.btn} ${p.btnSmall}`} aria-label={`Delete "${t.title}"`} title="Delete this reminder"
                    onClick={() => { if (confirm(`Delete “${t.title}”?`)) act(() => apiSend(`/api/crm/tasks/${t.id}`, 'DELETE'), 'Deleted.'); }}>Delete</button>
                </div>
              ))}
                      </>),
          inquiries: (<>
              {d.newInquiries.map((i) => (
                <button key={i.id} type="button" className={w.item} onClick={() => i.contact_id && openContact(i.contact_id, i.deal_id)}>
                  <span className={w.avatar} style={{ background: avatarColor(i.contact_id ?? i.id) }}>{initials(i.name)}</span>
                  <span className={w.itemMain}>
                    <span className={w.itemTitle}>{i.name}{i.project_type ? <span className={w.muted} style={{ fontWeight: 500 }}> · {i.project_type}</span> : null}</span>
                    <span className={w.itemSub}>{[i.budget && `Budget ${i.budget}`, i.source && `via ${i.source}`, i.email].filter(Boolean).join(' · ')}</span>
                  </span>
                  <span className={w.itemWhen}>{timeAgo(i.created_at)}</span>
                </button>
              ))}
                      </>),
          signatures: (<>
              {d.proposalsAwaiting.map((pr) => (
                <div key={`${pr.kind}:${pr.id}`} className={w.item} style={{ cursor: 'default', alignItems: 'center' }}>
                  <div className={w.itemMain}>
                    {pr.kind === 'builder'
                      ? <Link href={`/admin/crm/proposals/${pr.id}/edit`} className={w.itemTitle} style={{ color: 'inherit', textDecoration: 'none' }}>{pr.title}</Link>
                      : <button type="button" className={w.itemTitle} style={{ all: 'unset', cursor: 'pointer', fontWeight: 700 }} onClick={() => openClient(pr.client_id)}>{pr.title}</button>}
                    <p className={w.itemSub}>
                      {[
                        pr.client_name,
                        pr.total_cents != null && formatMoneyCents(pr.total_cents, pr.currency),
                        pr.kind === 'builder' ? (pr.viewed ? 'opened' : 'not opened yet') : 'uploaded PDF',
                        pr.since && `sent ${timeAgo(pr.since)}`,
                        pr.last_reminded_at && `reminded ${timeAgo(pr.last_reminded_at)}`,
                      ].filter(Boolean).join(' · ')}
                    </p>
                  </div>
                  <button type="button" className={`${p.btn} ${p.btnSmall}`} onClick={() => setReminding({
                    title: 'Remind about proposal',
                    target: pr.kind === 'builder' ? { kind: 'proposal', id: pr.id } : { kind: 'portal_proposal', id: pr.id },
                  })}>Remind</button>
                </div>
              ))}
                      </>),
          'monthly-waiting': (<>
              {monthly.waiting.map((x) => (
                <div key={x.id} className={w.item} style={{ cursor: 'default', alignItems: 'center', flexWrap: 'wrap' }}>
                  <button type="button" className={w.itemMain} style={{ all: 'unset', flex: 1, minWidth: 0, cursor: 'pointer' }} onClick={() => openContact(x.contact_id)}>
                    <span className={w.itemTitle}>{x.client_name}</span>
                    <span className={w.itemSub}>{x.name} · {usd(x.monthly_cents)} a month · {x.state === 'approved' ? 'they said yes, finish setting it up' : `sent ${x.sent_at ? timeAgo(x.sent_at) : ''}${x.viewed_at ? ', opened' : ''}`}</span>
                  </button>
                  <PlanActions plan={x} onDone={monthlyDone} />
                </div>
              ))}
                      </>),
          monthly: (<>
              {monthly.offer.map((x) => (
                <div key={x.project_id} className={w.item} style={{ cursor: 'default', alignItems: 'center', flexWrap: 'wrap' }}>
                  <button type="button" className={w.itemMain} style={{ all: 'unset', flex: 1, minWidth: 0, cursor: 'pointer' }} onClick={() => openContact(x.contact_id)}>
                    <span className={w.itemTitle}>{x.client_name}</span>
                    <span className={w.itemSub}>{x.project_name} · finished {timeAgo(x.completed_at)}</span>
                  </button>
                  <button type="button" className={`${p.btn} ${p.btnSmall}`} onClick={() => act(() => apiSend('/api/admin/monthly', 'POST', { action: 'dismiss', project_id: x.project_id }), 'Taken off the list.')}>Not interested</button>
                  <button type="button" className={`${p.btn} ${p.btnSmall} ${p.btnPrimary}`} onClick={() => setMoving({ contact: x.contact_id, project: x.project_id })}>Move to monthly</button>
                </div>
              ))}
                      </>),
          contracts: (<>
              {unsigned.map((c) => (
                <div key={c.id} className={w.item} style={{ cursor: 'default', alignItems: 'center' }}>
                  <button type="button" className={w.itemMain} style={{ all: 'unset', flex: 1, minWidth: 0, cursor: c.crm_contact_id ? 'pointer' : 'default' }} onClick={() => c.crm_contact_id && openContact(c.crm_contact_id)}>
                    <span className={w.itemTitle}>{c.client_name ?? c.email ?? 'Client'}</span>
                    <span className={w.itemSub}>{c.title}{c.held_invoices ? ` · ${c.held_invoices === 1 ? 'invoice' : `${c.held_invoices} invoices`} locked` : ''}</span>
                  </button>
                  <span className={w.itemWhen}>sent {timeAgo(c.sent_at)}</span>
                  <button type="button" className={`${p.btn} ${p.btnSmall}`} onClick={() => setReminding({ title: `Remind about the ${c.title}`, target: { kind: 'contract', id: c.id } })}>Remind</button>
                </div>
              ))}
                      </>),
          invoices: (<>
              {d.unpaidInvoices.map((inv) => (
                <div key={inv.id} className={w.item} style={{ cursor: 'default', alignItems: 'center' }}>
                  <Link href={`/admin/invoices/${inv.id}`} className={w.itemMain} style={{ flex: 1, minWidth: 0, color: 'inherit', textDecoration: 'none' }}>
                    <span className={w.itemTitle}>{inv.client_name} · {formatMoneyCents(inv.amount_cents)}</span>
                    <span className={w.itemSub}>{[inv.invoice_number, inv.project_name, inv.last_reminded_at && `reminded ${timeAgo(inv.last_reminded_at)}`].filter(Boolean).join(' · ')}</span>
                  </Link>
                  <span className={w.itemWhen} style={inv.overdue ? { color: 'var(--a-danger)', fontWeight: 700 } : undefined}>{inv.overdue ? 'Overdue' : 'Due'} {formatDate(inv.due_date)}</span>
                  <button type="button" className={`${p.btn} ${p.btnSmall}`} onClick={() => setReminding({ title: 'Remind about invoice', target: { kind: 'invoice', id: inv.id } })}>Remind</button>
                </div>
              ))}
                      </>),
          'pay-over-time': (<>
              {plans.map((a) => (
                <div key={a.estimate_id} className={w.item} style={{ cursor: 'default', alignItems: 'center' }}>
                  <span className={w.itemMain} style={{ flex: 1, minWidth: 0 }}>
                    <span className={w.itemTitle}>{a.client_name || a.accepted_by || 'Client'} <span className={w.muted} style={{ fontWeight: 500 }}>· {formatMoneyCents(a.total_cents)}</span></span>
                    <span className={w.itemSub}>Chose pay over time on {a.title ? `“${a.title}”` : a.estimate_number}{a.accepted_by ? ` · ${a.accepted_by}` : ''}</span>
                  </span>
                  <span className={w.itemWhen}>{timeAgo(a.requested_at)}</span>
                  {a.contact_id && <button type="button" className={`${p.btn} ${p.btnSmall}`} onClick={() => openContact(a.contact_id!)}>Open</button>}
                  <Link href={`/admin/invoices?estimate=${a.estimate_id}`} className={`${p.btn} ${p.btnSmall} ${p.btnPrimary}`}>Set up plan</Link>
                </div>
              ))}
                      </>),
          'portal-accepted': (<>
              {accepted.map((a) => (
                <div key={a.estimate_id} className={w.item} style={{ cursor: 'default', alignItems: 'center' }}>
                  <span className={w.itemMain} style={{ flex: 1, minWidth: 0 }}>
                    <span className={w.itemTitle}>{a.client_name || a.accepted_by || a.email || 'Client'} <span className={w.muted} style={{ fontWeight: 500 }}>· {formatMoneyCents(a.total_cents)}</span></span>
                    <span className={w.itemSub}>{a.from_proposal ? 'Signed the proposal' : 'Accepted the estimate'} {a.title ? `“${a.title}”` : a.estimate_number}{a.accepted_by ? ` · ${a.accepted_by}` : ''}</span>
                  </span>
                  <span className={w.itemWhen}>{timeAgo(a.accepted_at)}</span>
                  {a.contact_id && <button type="button" className={`${p.btn} ${p.btnSmall}`} onClick={() => openContact(a.contact_id!)}>Open</button>}
                  <button type="button" className={`${p.btn} ${p.btnSmall} ${p.btnPrimary}`} onClick={() => setUpPortal(a)} disabled={settingUp === a.estimate_id}>
                    {settingUp === a.estimate_id ? 'Setting up…' : 'Set up portal'}
                  </button>
                </div>
              ))}
                      </>),
          'portal-setup': (<>
              {setups.map((st) => {
                const left = Object.entries(st.steps).filter(([, v]) => !v).map(([k]) => ({ invite: 'invite', questionnaire: 'questionnaires', billing: 'estimate or invoice', milestones: 'milestones' } as Record<string, string>)[k]);
                return (
                  <div key={st.project_id} className={w.item} style={{ cursor: 'default', alignItems: 'center' }}>
                    <span className={w.itemMain} style={{ flex: 1, minWidth: 0 }}>
                      <span className={w.itemTitle}>{st.project_name} <span className={w.muted} style={{ fontWeight: 500 }}>· {st.client_name}</span></span>
                      <span className={w.itemSub}>Still to do: {left.join(', ')}</span>
                    </span>
                    <span className={w.itemWhen}>{timeAgo(st.created_at)}</span>
                    {st.contact_id
                      ? <button type="button" className={`${p.btn} ${p.btnSmall} ${p.btnPrimary}`} onClick={() => openContact(st.contact_id!, st.deal_id, 'client')}>Set up</button>
                      : <Link href={`/admin/crm/contacts?view=client&client=${st.client_id}`} className={`${p.btn} ${p.btnSmall} ${p.btnPrimary}`}>Set up</Link>}
                  </div>
                );
              })}
                      </>),
          questionnaires: (<>
              {waitingQs.map((a) => (
                <div key={a.id} className={w.item} style={{ cursor: 'default', alignItems: 'center' }}>
                  <Link href={`/admin/questionnaires/responses/${a.id}`} className={w.itemMain} style={{ flex: 1, minWidth: 0, color: 'inherit', textDecoration: 'none' }}>
                    <span className={w.itemTitle}>{a.company_name || a.client_name || 'Client'} · {a.title}</span>
                    <span className={w.itemSub}>{a.status === 'not_started' ? 'Not started' : a.status === 'reopened' ? 'Reopened' : 'In progress'} · {a.answered} of {a.total} answered</span>
                  </Link>
                  <span className={w.itemWhen}>{timeAgo(a.assigned_at)}</span>
                  <button type="button" className={`${p.btn} ${p.btnSmall}`} onClick={() => setReminding({ title: `Remind about ${a.title}`, target: { kind: 'questionnaire', id: a.id } })}>Remind</button>
                </div>
              ))}
                      </>),
          assets: (<>
              {waitingAssets.map((a) => (
                <div key={a.id} className={w.item} style={{ cursor: 'default', alignItems: 'center' }}>
                  <button type="button" className={w.itemMain} style={{ all: 'unset', flex: 1, minWidth: 0, cursor: 'pointer' }} onClick={() => openClient(a.client_id)}>
                    <span className={w.itemTitle}>{a.company_name || a.client_name || 'Client'} · {a.title}</span>
                    <span className={w.itemSub}>{a.status === 'submitted' ? 'Sent back — ready to check' : 'Waiting on them'} · {a.done} of {a.total} sent{a.due_date ? ` · needed by ${new Date(`${a.due_date}T12:00:00`).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}` : ''}</span>
                  </button>
                  <span className={w.itemWhen}>{timeAgo(a.submitted_at ?? a.created_at)}</span>
                  {(a.status === 'open' || a.done < a.total) && <button type="button" className={`${p.btn} ${p.btnSmall}`} onClick={() => setReminding({ title: `Remind about ${a.title}`, target: { kind: 'asset_request', id: a.id } })}>Remind</button>}
                  {a.status !== 'open' && <button type="button" className={`${p.btn} ${p.btnSmall} ${p.btnPrimary}`} onClick={() => openClient(a.client_id)}>Check</button>}
                </div>
              ))}
                      </>),
          content: (<>
              {contentWaiting.map((x) => (
                <Link key={x.client_id} href={`/admin/content?client=${x.client_id}`} className={w.item} style={{ color: 'inherit', textDecoration: 'none' }}>
                  <span className={w.itemMain}>
                    <span className={w.itemTitle}>{x.name}{x.company ? ` · ${x.company}` : ''}</span>
                    <span className={w.itemSub}>
                      {[x.new_count ? `${x.new_count} new to watch` : null, x.changes ? `${x.changes} ${x.changes === 1 ? 'post needs' : 'posts need'} changes` : null, x.approved ? `${x.approved} approved, ready to post` : null].filter(Boolean).join(' · ')}
                    </span>
                  </span>
                  {x.last_upload && <span className={w.itemWhen}>{timeAgo(x.last_upload)}</span>}
                </Link>
              ))}
                      </>),
          palettes: (<>
              {waitingPalettes.map((x) => (
                <div key={x.id} className={w.item} style={{ cursor: 'default', alignItems: 'center' }}>
                  <button type="button" className={w.itemMain} style={{ all: 'unset', flex: 1, minWidth: 0, cursor: 'pointer' }} onClick={() => openClient(x.client_id)}>
                    <span className={w.itemTitle}>{x.company_name || x.client_name || 'Client'} · {x.title}</span>
                    <span className={w.itemSub}>{x.status === 'submitted' ? 'They sent a palette' : x.status === 'declined' ? 'They declined yours' : x.kind === 'request' && !x.colors.length ? 'Waiting on their colors' : 'Waiting on their approval'}</span>
                    {x.colors.length > 0 && <span style={{ display: 'block', marginTop: 6 }}><PaletteView colors={x.colors} size="sm" /></span>}
                  </button>
                  <span className={w.itemWhen}>{timeAgo(x.responded_at ?? x.created_at)}</span>
                  {x.status === 'open' && <button type="button" className={`${p.btn} ${p.btnSmall}`} onClick={() => setReminding({ title: `Remind about ${x.title}`, target: { kind: 'color_palette', id: x.id } })}>Remind</button>}
                  {x.status !== 'open' && <button type="button" className={`${p.btn} ${p.btnSmall} ${p.btnPrimary}`} onClick={() => openClient(x.client_id)}>Look</button>}
                </div>
              ))}
                      </>),
          'call-requests': (<>
              {(d.callRequests ?? []).map((c) => (
                <Link key={c.id} href="/admin/crm/calls" className={w.item} style={{ color: 'inherit', textDecoration: 'none' }}>
                  <span className={w.avatar} style={{ background: avatarColor(c.contact_id ?? c.id) }}>{initials(c.name)}</span>
                  <span className={w.itemMain}>
                    <span className={w.itemTitle}>{c.name}{c.company ? ` · ${c.company}` : ''}</span>
                    <span className={w.itemSub}>{(c.notes ?? '').split('\n')[0] || 'Call'}</span>
                  </span>
                  <span className={w.itemWhen}>{new Date(c.starts_at).toLocaleString('en-US', { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: 'America/Chicago' })}</span>
                </Link>
              ))}
                      </>),
          quiet: (<>
              {today.quiet.map((q) => (
                <button key={q.id} type="button" className={w.item} onClick={() => openContact(q.contact_id, q.id)}>
                  <span className={w.avatar} style={{ background: avatarColor(q.contact_id) }}>{initials(q.name)}</span>
                  <span className={w.itemMain}>
                    <span className={w.itemTitle}>{q.title}</span>
                    <span className={w.itemSub}>{q.name} · {STAGE_LABEL[q.stage]}</span>
                  </span>
                  <span className={w.itemWhen}>{timeAgo(q.last_touch_at)}</span>
                </button>
              ))}
                      </>),
          reviews: (<>
              {d.reviewsToApprove.map((r) => (
                <Link key={r.id} href="/admin/reviews" className={w.item} style={{ color: 'inherit', textDecoration: 'none' }}>
                  <span className={w.itemMain}>
                    <span className={w.itemTitle}>{r.display_name ?? 'Client'}{r.rating ? ` · ${'★'.repeat(r.rating)}` : ''}: approve?</span>
                    {r.body && <span className={w.itemSub}>“{r.body.length > 110 ? `${r.body.slice(0, 110)}…` : r.body}”</span>}
                  </span>
                  <span className={w.itemWhen}>{timeAgo(r.submitted_at)}</span>
                </Link>
              ))}
              {d.reviewCandidates.map((c) => (
                <button key={c.deal_id} type="button" className={w.item} onClick={() => openContact(c.contact_id, c.deal_id)}>
                  <span className={w.itemMain}>
                    <span className={w.itemTitle}>Ask {c.contact_name} for a review</span>
                    <span className={w.itemSub}>{c.deal_title} · won {timeAgo(c.won_at)}</span>
                  </span>
                </button>
              ))}
                      </>),
        };
        return (
          <>
            <div className={h.strip}>
              <Stat label="Follow-ups due" value={String(dueNow.length)} note={overdue ? `${overdue} overdue` : upcoming.length ? `${upcoming.length} more this week` : 'all clear'} hot={overdue > 0} href="#follow-ups" />
              <Stat label="New inquiries" value={String(d.newInquiries.length)} hot={d.newInquiries.length > 0} href="#inquiries" />
              <Stat label="Awaiting signature" value={String(d.proposalsAwaiting.length)} href="#signatures" />
              <Stat label="Overdue invoices" value={formatMoneyCents(d.unpaidTotals.overdue_cents)} hot={d.unpaidTotals.overdue_cents > 0} note={d.unpaidTotals.due_cents ? `${formatMoneyCents(d.unpaidTotals.due_cents)} not yet due` : undefined} href="#invoices" />
              <Stat label="Open pipeline" value={formatMoneyCents(d.pipeline.open_value_cents)} note={`${formatMoneyCents(d.pipeline.won_this_month_cents)} won this month`} href="/admin/crm/pipeline" />
              {d.traffic && <Stat label="Visits this week" value={d.traffic.visits.toLocaleString()} note={change(d.traffic.visits, d.traffic.previous_visits) ?? undefined} href="/admin/analytics" />}
            </div>

            <div className={h.layout}>
              <div className={h.column}>
                <h2 className={h.columnTitle}>Needs you</h2>
                {showing.length === 0 ? (
                  <div className={h.allClear}>
                    <h2>All clear</h2>
                    <p>Nothing is waiting on you. A good moment to reach out to a few prospects or post something new.</p>
                    <div>
                      <Link href="/admin/crm/contacts?view=prospect" className={`${p.btn} ${p.btnPrimary}`}>Prospects</Link>
                      <Link href="/admin/crm/emails" className={p.btn}>Write an email</Link>
                    </div>
                  </div>
                ) : showing.map((n) => (
                  <Card key={n.id} id={n.id} title={n.title} count={n.count} hot={n.hot} note={n.note} link={n.link}>
                    {bodies[n.id]}
                  </Card>
                ))}
                {showing.length > 0 && clear.length > 0 && (
                  <p className={h.clear}>
                    <strong>Nothing waiting on:</strong>
                    {clear.map((n) => <span key={n.id} className={h.chip}>{n.title}</span>)}
                  </p>
                )}
              </div>

              <div className={h.column}>
                <h2 className={h.columnTitle}>Your week</h2>
                <Card id="calls" title="Calls & meetings" count={d.upcomingCalls.length} link={{ href: '/admin/crm/calls', label: 'Calls' }} empty={d.upcomingCalls.length ? null : 'Nothing booked or on your calendar this week.'}>
              {d.upcomingCalls.map((c) => {
                const time = new Date(c.starts_at).toLocaleString('en-US', { timeZone: 'America/Chicago', weekday: 'short', hour: 'numeric', minute: '2-digit' });
                if (c.kind !== 'meeting') return (
                  <button key={c.id} type="button" className={w.item} onClick={() => c.contact_id && openContact(c.contact_id)}>
                    <span className={w.avatar} style={{ background: avatarColor(c.contact_id ?? c.id) }}>{initials(c.name)}</span>
                    <span className={w.itemMain}>
                      <span className={w.itemTitle}>{c.name}{c.company ? <span className={w.muted} style={{ fontWeight: 500 }}> · {c.company}</span> : null}</span>
                      <span className={w.itemSub}>{c.notes ? `Booked call · “${c.notes.length > 100 ? `${c.notes.slice(0, 100)}…` : c.notes}”` : 'Booked call'}</span>
                    </span>
                    <span className={w.itemWhen}>{time}</span>
                  </button>
                );
                const open = () => { if (c.contact_id) openContact(c.contact_id); };
                return (
                  <div key={c.id} className={w.item} role={c.contact_id ? 'button' : undefined} tabIndex={c.contact_id ? 0 : undefined}
                    style={{ cursor: c.contact_id ? 'pointer' : 'default' }} onClick={open}
                    onKeyDown={(e) => { if (e.key === 'Enter' && e.target === e.currentTarget) open(); }}>
                    <span className={w.avatar} style={{ background: c.contact_id ? avatarColor(c.contact_id) : '#9a958f' }}>{c.contact_id ? initials(c.name) : '◷'}</span>
                    <span className={w.itemMain}>
                      <span className={w.itemTitle}>{c.name}{c.company ? <span className={w.muted} style={{ fontWeight: 500 }}> · {c.company}</span> : null}</span>
                      <span className={w.itemSub}>
                        {[c.contact_id ? c.subject : null, 'Outlook calendar', c.matched_by === 'name' && 'matched by name'].filter(Boolean).join(' · ')}
                        {c.join_url && <> · <a href={c.join_url} target="_blank" rel="noreferrer" onClick={(e) => e.stopPropagation()}>Join</a></>}
                      </span>
                    </span>
                    <span style={{ display: 'grid', gap: 6, justifyItems: 'end' }}>
                      <span className={w.itemWhen}>{time}</span>
                      {c.event_id && <MeetingLink eventId={c.event_id} contactId={c.contact_id} matchedBy={c.matched_by} onDone={refresh} />}
                    </span>
                  </div>
                );
              })}
                            </Card>

                <Card id="work" title="Work in progress" count={work.length} hot={work.some((r) => r.needs_start_stats)} link={{ href: '/admin/projects', label: 'All projects' }} empty={work.length ? null : 'Projects with work under way show up here: a checklist, a paid invoice or logged hours.'}>
                  <div className={h.work}>
                    {work.map((r) => {
                      const pct = r.progress;
                      return (
                        <Link key={r.id} href={`/admin/projects/${r.id}`} className={h.workRow}>
                          <span className={h.workTop}><strong>{r.name}</strong><span>{r.kind === 'care' ? 'Monthly' : `${pct}%`}</span></span>
                          <span className={h.workSub}>{r.client}{r.social ? ' · social media' : ''}</span>
                          {r.kind !== 'care' && <span className={h.bar}><span style={{ width: `${pct}%` }} /></span>}
                          {r.needs_start_stats && <span className={h.flag}>Add starting stats</span>}
                          {pct >= 100 && <span className={h.flagGreen}>At 100% · send the summary</span>}
                        </Link>
                      );
                    })}
                  </div>
                </Card>

                <Card id="pipeline" title="Pipeline" link={{ href: '/admin/crm/pipeline', label: 'Board' }}>
                  <div className={h.stages}>
                    {CRM_STAGES.map((stage) => {
                      const row = d.pipeline.stages[stage];
                      return (
                        <Link key={stage} href="/admin/crm/pipeline" className={h.stage}>
                          <span>{STAGE_LABEL[stage]}</span>
                          <span className={h.stageBar}><span style={{ width: `${((row.value_cents ?? 0) / maxStage) * 100}%`, background: STAGE_COLOR[stage] }} /></span>
                          <span className={h.stageValue}>{row.count} · {row.value_cents ? formatMoneyCents(row.value_cents) : '—'}</span>
                        </Link>
                      );
                    })}
                  </div>
                </Card>

                <Card id="traffic" title="This week on the site" link={{ href: '/admin/analytics', label: 'Analytics' }} empty={d.traffic ? null : 'Analytics could not load.'}>
                  {d.traffic && (
                    <div className={h.traffic}>
                      <span className={h.trafficBig}>{d.traffic.visits.toLocaleString()} visits</span>
                      <span>{plural(d.traffic.inquiries, 'inquiry', 'inquiries')}{change(d.traffic.visits, d.traffic.previous_visits) ? ` · ${change(d.traffic.visits, d.traffic.previous_visits)}` : ''}</span>
                      {d.traffic.top_source && <span className={w.muted}>Most from {d.traffic.top_source.source} ({d.traffic.top_source.visits})</span>}
                      {d.traffic.top_insight && (
                        <span className={h.idea}>
                          <strong>Idea: {d.traffic.top_insight.title}</strong>
                          {d.traffic.top_insight.actions[0] && <span style={{ display: 'block', marginTop: 2 }}>{d.traffic.top_insight.actions[0]}</span>}
                        </span>
                      )}
                    </div>
                  )}
                </Card>
              </div>
            </div>
          </>
        );
      })()}

      {reminding && (
        <ReminderDialog
          key={JSON.stringify(reminding.target)}
          title={reminding.title}
          loadPreview={loadPreview}
          send={(input) => apiSend<ReminderResult>('/api/admin', 'POST', {
            action: 'send_reminder', target: reminding.target, channels: input.channels, note: input.note,
          })}
          saveContact={async (proposalClientId, phone, smsOptIn) => {
            await apiSend(`/api/proposal-clients/${proposalClientId}`, 'PATCH', { phone, sms_opt_in: smsOptIn });
          }}
          onClose={() => setReminding(null)}
          onSent={refresh}
        />
      )}
    </div>
  );
}

function Stat({ label, value, note, hot, href }: { label: string; value: string; note?: string; hot?: boolean; href: string }) {
  return (
    <a href={href} className={h.stat}>
      <span className={h.statLabel}>{label}</span>
      <span className={`${h.statValue} ${hot ? h.statHot : ''}`}>{value}</span>
      {note && <span className={h.statNote}>{note}</span>}
    </a>
  );
}

function Card({ id, title, count, hot, note, link, empty, children }: {
  id: string;
  title: string;
  count?: number;
  hot?: boolean;
  note?: string;
  link?: { href: string; label: string };
  empty?: string | null;
  children: React.ReactNode;
}) {
  return (
    <section id={id} className={w.card}>
      <div className={w.cardHead}>
        <h2 className={w.cardTitle}>{title}</h2>
        {count ? <span className={`${w.cardCount} ${hot ? w.cardHot : ''}`}>{count}</span> : null}
        {note && <span className={w.muted} style={{ fontSize: 12.5 }}>{note}</span>}
        {link && <Link href={link.href} className={w.cardLink}>{link.label} →</Link>}
      </div>
      {empty ? <p className={w.empty}>{empty}</p> : children}
    </section>
  );
}
