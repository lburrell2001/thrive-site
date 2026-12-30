'use client';

// A project's one home (2026-12-16). Tabs:
//  Work — the work log (089), the client's progress bar, the checklist (052),
//         social growth and the completion summary (one report per invoice).
//  Money — its estimates, invoices (mark paid, deposits, recurring) and proposals.
//  From the client — questionnaires, file requests, brain dumps and requests, files.
//  Details — name and stages, milestones, activity, archive or delete.
// Money, From the client and Details are the Client tab's project parts
// (ProjectPanels), read from the client's data.

import { use, useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useCrm } from '../../crm/CrmContext';
import { ProjectPanels, clientApi, type ClientData } from '../../clients/ClientPortal';
import p from '../../proposals/proposals.module.css';
import w from '../../crm/workspace.module.css';
import k from '../work.module.css';
import { apiGet, apiSend, formatDate } from '../../proposals/adminApi';
import { Toast, useToast } from '../../proposals/Toast';
import { DEFAULT_METRICS, PLATFORMS, growth, hasEndingStats, hasStartingStats, titleKey, type Metric, type ProjectTask, type SocialAccount } from '@/lib/projectWork';
import { changeText, type ReportData } from '@/lib/reportPDF';
import { formatLineMoney } from '@/lib/lineItems';
import { byDay, hoursText, totalMinutes, type WorkLogEntry } from '@/lib/workLog';
import WorkLogCard from '../WorkLogCard';
import { MonthlyDialog } from '../../clients/MonthlyDialog';
import { PlanActions } from '../../clients/PlanActions';
import { hoursOf, planMonth, type MonthlyPlanView } from '@/lib/monthlyPlan';
import { longDay, usd } from '@/lib/autopay';

type Data = {
  project: { id: string; name: string; kind: string | null; status: string; progress: number; completed_at: string | null; crm_deal_id: string | null; created_at: string };
  client: { id: string; full_name: string; company_name: string; email: string | null };
  tasks: ProjectTask[];
  accounts: SocialAccount[];
  reports: { id: string; sent_at: string; sent_to: string | null; invoice_id: string | null }[];
  invoices: { id: string; invoice_number: string; amount_cents: number; status: string; paid_cents: number; lines: number; project_name: string; invoice_date: string; items: string[] }[];
  estimates: { id: string; estimate_number: string; title: string; total_cents: number; status: string; accepted_at: string | null; lines: number }[];
  deal: { id: string; title: string; stage: string; closed_at: string | null; monthly_cents: number | null } | null;
  started_at: string;
  log: WorkLogEntry[];
  log_ready: boolean;
  /** The client's monthly plan (105): this project's own, or whichever they have. */
  plan?: MonthlyPlanView | null;
  website?: boolean;
  contact_id?: string | null;
};

type Tab = 'work' | 'money' | 'client' | 'details';
const TABS: { id: Tab; label: string }[] = [
  { id: 'work', label: 'Work' },
  { id: 'money', label: 'Money' },
  { id: 'client', label: 'From the client' },
  { id: 'details', label: 'Details' },
];
const STAGE_LABEL: Record<string, string> = { lead: 'New lead', contacted: 'Contacted', proposal: 'Quote sent', won: 'Won', lost: 'Lost' };

const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Chicago' }).format(new Date());
const toNum = (v: string): number | null => {
  const n = Number.parseFloat(v.replace(/[,%\s]/g, ''));
  return Number.isFinite(n) ? n : null;
};

export default function ProjectWorkPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState('');
  const [newTask, setNewTask] = useState('');
  const [busy, setBusy] = useState(false);
  const [report, setReport] = useState<{ email: string; note: string; next: string; close: boolean } | null>(null);
  // The invoice the report is for (each invoice gets its own); null = the first without one.
  const [picked, setPicked] = useState<string | null>(null);
  // The progress slider while it's being dragged (saved on release).
  const [dragging, setDragging] = useState<number | null>(null);
  // The finish section: open by itself at 100%, or when opened.
  const [openFinish, setOpenFinish] = useState<boolean | null>(null);
  const [moving, setMoving] = useState(false);
  const committing = useRef(false);
  const { toast, show } = useToast();
  const router = useRouter();
  const { contacts, openContact } = useCrm();
  const search = useSearchParams();
  const [tab, setTab] = useState<Tab>(() => {
    const t = search.get('tab');
    return TABS.some((x) => x.id === t) ? (t as Tab) : 'work';
  });
  // The client's data (the Client tab's read), for the Money / From the client / Details tabs.
  const [clientData, setClientData] = useState<ClientData | null>(null);
  const clientId = data?.client.id ?? null;
  const loadClient = useCallback(async () => {
    if (!clientId) return;
    const r = await clientApi({ action: 'get_client_data', clientId });
    if (!r.error) setClientData(r.data as ClientData);
  }, [clientId]);
  useEffect(() => {
    if (!clientId) return;
    let cancelled = false;
    clientApi({ action: 'get_client_data', clientId }).then((r) => { if (!cancelled && !r.error) setClientData(r.data as ClientData); });
    return () => { cancelled = true; };
  }, [clientId]);

  function pickTab(t: Tab) {
    setTab(t);
    const url = new URL(window.location.href);
    if (t === 'work') url.searchParams.delete('tab'); else url.searchParams.set('tab', t);
    window.history.replaceState(null, '', url);
  }

  const load = useCallback(async () => {
    try {
      const d = await apiGet<Data>(`/api/work/${id}`);
      setData(d);
      setReport((cur) => cur ?? {
        email: d.client.email ?? '',
        note: '',
        next: d.project.kind === 'social'
          ? 'Keep the momentum going: staying on monthly social keeps your growth compounding. Reply to this email and we’ll keep your calendar full.'
          : d.plan ? `Next up is ${d.plan.name}, which keeps your site looked after each month.` : 'Keep your site fast, secure and up to date with a monthly care plan. Reply to this email and I’ll set it up.',
        close: true,
      });
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not load');
    }
  }, [id]);

  useEffect(() => {
    let cancelled = false;
    apiGet<Data>(`/api/work/${id}`)
      .then((d) => {
        if (cancelled) return;
        setData(d);
        setReport({
          email: d.client.email ?? '',
          note: '',
          next: d.project.kind === 'social'
            ? 'Keep the momentum going: staying on monthly social keeps your growth compounding. Reply to this email and we’ll keep your calendar full.'
            : d.plan ? `Next up is ${d.plan.name}, which keeps your site looked after each month.` : 'Keep your site fast, secure and up to date with a monthly care plan. Reply to this email and I’ll set it up.',
          close: true,
        });
      })
      .catch((e) => { if (!cancelled) setError(e instanceof Error ? e.message : 'Could not load'); });
    return () => { cancelled = true; };
  }, [id]);

  async function act(body: Record<string, unknown>, done?: string): Promise<boolean> {
    setBusy(true);
    let saved = false;
    try {
      await apiSend(`/api/work/${id}`, 'POST', body);
      if (done) show(done);
      saved = true;
      await load();
      void loadClient();
    } catch (e) {
      show(e instanceof Error ? e.message : 'Could not save', 'error');
    }
    setBusy(false);
    return saved;
  }

  if (error) return <div className={w.page}><p className={k.error}>{error}</p><Link href="/admin/projects" className={k.back}>← Projects</Link></div>;
  if (!data || !report) return <div className={w.page}><p className={w.muted}>Loading…</p></div>;

  const { project, client, tasks, accounts } = data;
  const done = tasks.filter((t) => t.done_at).length;
  // The project's own progress bar: the one the client sees and the Client tab edits.
  const pct = dragging ?? project.progress ?? 0;
  const sharedLog = data.log.filter((e) => e.shared);
  const social = project.kind === 'social';
  const clientName = client.company_name || client.full_name || 'Client';
  const reportsFor = (invId: string | null) => data.reports.filter((r) => r.invoice_id === invId);
  const invoice = data.invoices.find((i) => i.id === picked)
    ?? data.invoices.find((i) => !reportsFor(i.id).length)
    ?? data.invoices[0]
    ?? null;
  // The report's items: the invoice's lines, with done dates from the matching checklist task.
  const byTitle = new Map(tasks.map((t) => [titleKey(t.title), t]));
  const items = invoice
    ? invoice.items.map((title) => ({ title, task: byTitle.get(titleKey(title)) ?? null }))
    : tasks.map((t) => ({ title: t.title, task: t }));
  const itemsDone = items.filter((i) => i.task?.done_at).length;
  const offChecklist = items.filter((i) => !i.task).length;
  const invoiced = invoice?.amount_cents ?? 0;
  const paid = invoice?.paid_cents ?? 0;
  const sentForThis = reportsFor(invoice?.id ?? null);
  const othersLeft = invoice ? data.invoices.filter((i) => i.id !== invoice.id && !reportsFor(i.id).length) : [];
  const unusedEstimates = data.estimates.filter((e) => e.lines > 0 && !tasks.some((t) => t.estimate_id === e.id));

  function reportData(): ReportData {
    return {
      project: project.name,
      client: clientName,
      started_on: (invoice?.invoice_date ?? data!.started_at).slice(0, 10),
      finished_on: today(),
      items: items.map((i) => ({ title: i.title, done_on: i.task?.done_at ? i.task.done_at.slice(0, 10) : null })),
      social: social ? accounts.map((a) => ({ platform: a.platform, handle: a.handle, start_on: a.start_captured_on, end_on: a.end_captured_on, metrics: a.metrics })) : [],
      invoiced_cents: invoiced,
      paid_cents: paid,
      invoices: invoice ? [{ number: invoice.invoice_number, amount_cents: invoice.amount_cents, paid_cents: invoice.paid_cents }] : [],
      invoice_id: invoice?.id ?? null,
      invoice: invoice?.invoice_number ?? null,
      next_step: report!.next,
      note: report!.note,
      work: sharedLog.length ? {
        minutes: totalMinutes(sharedLog),
        days: byDay(sharedLog).map((d) => ({ day: d.day, minutes: d.minutes, items: d.entries.map((e) => e.description) })),
      } : null,
    };
  }

  async function previewReport() {
    const { generateReportPDF } = await import('@/lib/reportPDF');
    await generateReportPDF(reportData());
  }

  async function sendReport() {
    if (!report) return;
    const left = items.length - itemsDone;
    if (left > 0 && !window.confirm(`${left} item${left === 1 ? ' is' : 's are'} not ticked off. They’ll show as in progress on the report. Send it anyway?`)) return;
    const finishes = othersLeft.length === 0;
    const what = invoice ? `the completion report for ${invoice.invoice_number}` : 'the completion report';
    const after = finishes
      ? ` The project will be marked complete (100%) and archived on their profile${report.close && data!.deal?.stage === 'won' && !data!.deal.closed_at ? ' and the deal closed (work finished)' : ''}.`
      : ` The project stays open until ${othersLeft.map((i) => i.invoice_number).join(', ')} ${othersLeft.length === 1 ? 'has its' : 'have their'} report too.`;
    if (!window.confirm(`Email ${what} to ${report.email}?${after}`)) return;
    setBusy(true);
    try {
      const { generateReportPDF } = await import('@/lib/reportPDF');
      const d = reportData();
      const pdf = await generateReportPDF(d, { output: 'base64' });
      await apiSend(`/api/work/${id}`, 'POST', { action: 'send_report', email: report.email, note: report.note, pdf, data: d, close_deal: report.close, invoice_id: invoice?.id ?? null });
      show(`${invoice ? `${invoice.invoice_number} report` : 'Completion report'} sent to ${report.email}.`);
      setPicked(null);
      await load();
    } catch (e) {
      show(e instanceof Error ? e.message : 'Could not send it', 'error');
    }
    setBusy(false);
  }

  function commitProgress() {
    if (dragging === null || committing.current) return;
    const to = dragging;
    if (to === project.progress) { setDragging(null); return; }
    committing.current = true;
    void act({ action: 'set_progress', progress: to }, to === 100 ? 'At 100%. Send the completion summary.' : `Progress set to ${to}%.`).then(() => { setDragging(null); committing.current = false; });
  }

  const contact = (contacts ?? []).find((c) => c.portal_client_id === client.id) ?? null;
  const panelProject = clientData?.projects.find((x) => x.id === project.id) ?? null;
  // What each tab is waiting on, for its label.
  const sameProject = (deal: string | null | undefined, name: string | null | undefined) =>
    (!!project.crm_deal_id && deal === project.crm_deal_id) || (name ?? '').trim().toLowerCase() === project.name.trim().toLowerCase();
  const unpaid = (clientData?.invoices ?? []).filter((i) => sameProject((i as { crm_deal_id?: string | null }).crm_deal_id, i.project_name)
    && i.status !== 'paid' && !(i as { declined_at?: string | null }).declined_at).length;
  const openRequests = (clientData?.requests ?? []).filter((r) => r.project_name === project.name && r.status !== 'completed').length;
  const tabCount: Partial<Record<Tab, string>> = {
    money: unpaid ? `${unpaid} unpaid` : '',
    client: openRequests ? `${openRequests} open` : '',
  };
  const refreshAll = () => { void load(); void loadClient(); };

  // A monthly project (105) never finishes: hours this month instead of a progress bar.
  const care = project.kind === 'care';
  const plan = data.plan ?? null;
  const month = care && plan ? planMonth(plan.starts_on) : null;
  const usedMinutes = month ? totalMinutes(data.log.filter((e) => e.worked_on >= month.from && e.worked_on <= month.to)) : 0;
  const planDone = (message: string, tone?: 'ok' | 'error') => { setMoving(false); show(message, tone); refreshAll(); };
  const canMove = !care && !social && data.website && !plan && !!data.contact_id;
  const finishing = !care && project.progress === 100 && !sentForThis.length;
  const finishOpen = openFinish ?? (finishing || (!care && search.get('finish') === '1'));

  return (
    <div className={w.page}>
      <Link href="/admin/projects" className={k.back}>← Projects</Link>
      <div className={k.top}>
        <h1 className={w.title}>{project.name}</h1>
        <p className={w.sub}>
          {contact
            ? <button type="button" className={k.linkBtn} onClick={() => openContact(contact.id, null, 'client')}>{clientName}</button>
            : <Link href={`/admin/crm/contacts?view=client&client=${client.id}`}>{clientName}</Link>}
          {data.deal && (
            <>
              {' · deal '}
              {contact
                ? <button type="button" className={k.linkBtn} onClick={() => openContact(contact.id, data.deal!.id)}>{data.deal.title}</button>
                : data.deal.title}
              {` (${data.deal.closed_at ? 'closed' : STAGE_LABEL[data.deal.stage] ?? data.deal.stage})`}
            </>
          )}
          {' · started '}{formatDate(data.started_at)}
          {project.completed_at ? ` · finished ${formatDate(project.completed_at)}` : ''}
        </p>
        {care ? (
          <div className={k.progressCtl}>
            {plan ? <>
              <div className={k.progressRow}>
                <strong>{plan.name}, {usd(plan.monthly_cents)} a month</strong>
                {plan.state === 'paused' && <span className={k.flag}>Paused</span>}
                {plan.state === 'ended' && <span className={k.flagDone}>Ended</span>}
                <PlanActions plan={plan} onDone={planDone} canEnd />
              </div>
              {plan.hours_per_month && (
                <div className={k.progressRow}>
                  <span className={k.bar} style={{ maxWidth: 360 }}><span style={{ width: `${Math.min(100, (usedMinutes / 60 / plan.hours_per_month) * 100)}%` }} /></span>
                  <strong>{Number((usedMinutes / 60).toFixed(2))} of {hoursOf(plan.hours_per_month)} used</strong>
                </div>
              )}
              <span className={w.muted} style={{ fontSize: 12.5 }}>
                {month && plan.state !== 'ended' ? (today() < plan.starts_on ? `Starts ${longDay(plan.starts_on)}.` : `This month runs ${formatDate(month.from)} to ${formatDate(month.to)}.`) : ''}
                {plan.next_invoice_on ? ` Next invoice ${longDay(plan.next_invoice_on)}.` : ''}
                {plan.minimum_months ? ` Minimum ${plan.minimum_months} months.` : ''}
                {data.log.length ? ` ${hoursText(totalMinutes(data.log))} logged in all.` : ''}
              </span>
            </> : <span className={w.muted}>Monthly work.</span>}
          </div>
        ) : <div className={k.progressCtl}>
          <div className={k.progressRow}>
            <span className={k.progressBig}>{pct}%</span>
            <input type="range" min={0} max={100} step={5} value={pct} disabled={busy} aria-label="Project progress"
              onChange={(e) => setDragging(Number(e.target.value))}
              onPointerUp={commitProgress} onKeyUp={commitProgress} onBlur={commitProgress} />
          </div>
          <span className={w.muted} style={{ fontSize: 12.5 }}>
            The client’s progress bar, the same one on their profile.
            {tasks.length ? ` Checklist ${done} of ${tasks.length} done.` : ''}
            {data.log.length ? ` ${hoursText(totalMinutes(data.log))} logged.` : ''}
          </span>
          {canMove && <div><button type="button" className={`${p.btn} ${p.btnSmall} ${project.completed_at ? p.btnPrimary : ''}`} onClick={() => setMoving(true)}>Move to monthly</button></div>}
          {!care && plan && data.website && <span className={k.progressRow} style={{ fontSize: 13 }}>
            <span>{plan.state === 'offered' ? `${plan.name} is waiting on their OK.` : plan.state === 'approved' ? `They said yes to ${plan.name}.` : `On ${plan.name}.`}{' '}
              {plan.project_id && <Link href={`/admin/projects/${plan.project_id}`}>Open monthly work</Link>}</span>
            <PlanActions plan={plan} onDone={planDone} />
          </span>}
        </div>}
      </div>
      {moving && data.contact_id && <MonthlyDialog contactId={data.contact_id} projectId={id} onClose={() => setMoving(false)} onDone={planDone} />}

      <div className={w.tabs} role="tablist" aria-label="Project" style={{ marginBottom: 16 }}>
        {TABS.map((t) => (
          <button key={t.id} type="button" role="tab" aria-selected={tab === t.id} className={`${w.tab} ${tab === t.id ? w.tabOn : ''}`} onClick={() => pickTab(t.id)}>
            {t.label}{tabCount[t.id] ? ` · ${tabCount[t.id]}` : ''}
          </button>
        ))}
      </div>

      {tab !== 'work' && (
        panelProject && clientData
          ? <ProjectPanels key={`${tab}-${panelProject.name}`} section={tab} project={panelProject} clientId={client.id} data={clientData}
              onRefresh={refreshAll} onDeleted={() => router.push('/admin/projects')} />
          : <p className={w.muted}>Loading…</p>
      )}

      {tab === 'work' && <>
      {finishing && (
        <div className={k.finish}>
          <span>{project.name} is at 100%. Send {clientName} the completion summary: everything that was done{sharedLog.length ? `, the ${hoursText(totalMinutes(sharedLog))} of work day by day,` : ''} and what’s next.</span>
          <button type="button" className={`${p.btn} ${p.btnSmall}`} onClick={() => { setOpenFinish(true); setTimeout(() => document.getElementById('report')?.scrollIntoView({ behavior: 'smooth' }), 0); }}>Write the summary</button>
        </div>
      )}

      <div className={k.layout}>
        <WorkLogCard projectId={id} log={data.log} tasks={tasks} ready={data.log_ready} busy={busy} clientEmail={client.email}
          progress={care ? null : project.progress ?? 0} act={act} notify={(m, kind) => show(m, kind)} />

        <aside className={k.side}>
          <section className={`${k.card} ${k.sideCard}`}>
            <div className={k.cardHead}>
              <h2 className={k.cardTitle}>Checklist</h2>
              {tasks.length > 0 && <span className={k.count}>{done} of {tasks.length}</span>}
            </div>
          {tasks.length === 0 && <p className={w.muted}>No checklist yet. Add items below, or fill it from an estimate.</p>}
          <ul className={k.tasks}>
            {tasks.map((t) => (
              <li key={t.id} className={`${k.task} ${t.done_at ? k.taskDone : ''}`}>
                <input type="checkbox" checked={!!t.done_at} disabled={busy} aria-label={`Done: ${t.title}`}
                  onChange={(e) => act({ action: 'update_task', task_id: t.id, done: e.target.checked })} />
                <span className={k.taskText}>
                  <strong title={t.description || undefined}>{t.title}</strong>
                  {t.description && <span>{t.description}</span>}
                  {t.done_at && <span>Done {formatDate(t.done_at)}</span>}
                </span>
                <button type="button" className={k.iconBtn} aria-label={`Remove ${t.title}`} disabled={busy}
                  onClick={() => { if (window.confirm(`Remove “${t.title}” from the checklist?`)) void act({ action: 'delete_task', task_id: t.id }); }}>×</button>
              </li>
            ))}
          </ul>
          <form className={k.addRow} onSubmit={(e) => { e.preventDefault(); if (newTask.trim()) { void act({ action: 'add_task', title: newTask.trim() }); setNewTask(''); } }}>
            <input className={p.input} value={newTask} onChange={(e) => setNewTask(e.target.value)} placeholder="Add a task, e.g. Collect logo files" aria-label="New task" />
            <button type="submit" className={`${p.btn} ${p.btnSmall}`} disabled={busy || !newTask.trim()}>Add</button>
          </form>
          {data.invoices.some((i) => i.lines > 0) && (
            <div className={k.addRow} style={{ marginTop: 10 }}>
              <select className={p.select} defaultValue="" aria-label="Fill from an invoice"
                onChange={(e) => { if (e.target.value) void act({ action: 'from_invoice', invoice_id: e.target.value }, 'Added the invoice’s items.'); e.target.value = ''; }}>
                <option value="">Fill from an invoice…</option>
                {data.invoices.filter((i) => i.lines > 0).map((i) => (
                  <option key={i.id} value={i.id}>{i.invoice_number} · {i.project_name} · {formatLineMoney(i.amount_cents)} · {i.status === 'paid' ? 'paid' : i.paid_cents ? 'deposit paid' : 'unpaid'}</option>
                ))}
              </select>
            </div>
          )}
          {unusedEstimates.length > 0 && (
            <div className={k.addRow} style={{ marginTop: 10 }}>
              <select className={p.select} defaultValue="" aria-label="Fill from an estimate"
                onChange={(e) => { if (e.target.value) void act({ action: 'from_estimate', estimate_id: e.target.value }, 'Added the estimate’s items.'); e.target.value = ''; }}>
                <option value="">Fill from an estimate…</option>
                {unusedEstimates.map((e) => <option key={e.id} value={e.id}>{e.estimate_number} · {e.title || 'Untitled'} · {formatLineMoney(e.total_cents)}</option>)}
              </select>
            </div>
          )}
            {!social && !care && (
              <button type="button" className={k.socialLink} style={{ marginTop: 12 }} disabled={busy} onClick={() => act({ action: 'set_social', social: true })}>
                Social media project? Track follower growth
              </button>
            )}
          </section>
        </aside>
      </div>

      {social && (
        <section className={k.card} style={{ marginTop: 16, display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap' }}>
          <div style={{ flex: '1 1 260px' }}>
            <h2 className={k.cardTitle} style={{ margin: 0 }}>Their content</h2>
            <p className={w.muted} style={{ margin: '4px 0 0' }}>Videos and photos they send from Send Content in the portal, and the posts you send back for approval.</p>
          </div>
          <Link href={`/admin/content?client=${client.id}`} className={`${p.btn} ${p.btnPrimary}`}>Open content</Link>
        </section>
      )}

      {social && (
        <section className={k.card} style={{ marginTop: 16 }}>
          <div className={k.cardHead}>
            <h2 className={k.cardTitle}>Social growth</h2>
            <label className={k.check}>
              <input type="checkbox" checked={social} disabled={busy} onChange={(e) => act({ action: 'set_social', social: e.target.checked })} />
              Social media project
            </label>
          </div>
          {!social ? (
            <p className={w.muted}>For a social media package, tick this to track each account’s starting and ending stats. The completion report shows the growth.</p>
          ) : (
            <>
              {!hasStartingStats(accounts) && <p className={k.prompt}>Get the starting analytics now, before the work moves the numbers: followers, average views, engagement and anything else you want to show growth on.</p>}
              {accounts.map((a) => <AccountCard key={a.id} account={a} busy={busy} onSave={(body) => act({ action: 'save_account', account_id: a.id, ...body }, 'Saved.')} onDelete={() => act({ action: 'delete_account', account_id: a.id })} />)}
              <button type="button" className={`${p.btn} ${p.btnSmall}`} disabled={busy} onClick={() => act({ action: 'add_account' })}>+ Add an account</button>
            </>
          )}
        </section>
      )}

      {!care && <section id="report" className={k.card} style={{ marginTop: 16, scrollMarginTop: 20 }}>
        <div className={k.finishHead} role="button" tabIndex={0} aria-expanded={finishOpen}
          onClick={() => setOpenFinish(!finishOpen)} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setOpenFinish(!finishOpen); } }}>
          <div>
            <h2 className={k.cardTitle}>Finish the project</h2>
            <p>
              {data.reports.length
                ? data.reports.map((r) => `${data.invoices.find((i) => i.id === r.invoice_id)?.invoice_number ?? 'Summary'} sent ${formatDate(r.sent_at)}`).join(' · ')
                : finishing ? 'Ready: write what’s next and send the completion summary.' : `The completion summary: what was delivered${sharedLog.length ? ', the work day by day' : ''} and what’s next. Usually sent at 100%.`}
            </p>
          </div>
          <span className={k.textBtn}>{finishOpen ? 'Close' : sentForThis.length ? 'Open' : 'Write it'}</span>
        </div>
        {finishOpen && (
          <div style={{ marginTop: 16 }}>
        {data.invoices.length > 0 && (
          <div className={k.invoicePick} role="radiogroup" aria-label="Which invoice the report is for">
            <span className={p.label}>{data.invoices.length > 1 ? 'Each invoice gets its own report, listing its items' : 'The report lists this invoice’s items'}</span>
            {data.invoices.map((i) => {
              const sent = reportsFor(i.id)[0];
              return (
                <label key={i.id} className={`${k.pickRow} ${invoice?.id === i.id ? k.pickOn : ''}`}>
                  <input type="radio" name="report-invoice" checked={invoice?.id === i.id} onChange={() => setPicked(i.id)} />
                  <span className={k.pickMain}>
                    <strong>{i.invoice_number}</strong>
                    <span>{i.items.length} item{i.items.length === 1 ? '' : 's'} · {formatLineMoney(i.amount_cents)} · {i.status === 'paid' ? 'paid' : i.paid_cents > 0 ? `${formatLineMoney(i.paid_cents)} paid` : 'not paid yet'}</span>
                  </span>
                  {sent ? <span className={k.flagDone}>Report sent {formatDate(sent.sent_at)}</span> : <span className={k.flag}>No report yet</span>}
                </label>
              );
            })}
          </div>
        )}
        <div className={k.summary} style={{ marginTop: data.invoices.length ? 12 : 0 }}>
          <span><strong>{itemsDone}</strong> of {items.length} items delivered</span>
          {sharedLog.length > 0 && <span><strong>{hoursText(totalMinutes(sharedLog))}</strong> of work over {byDay(sharedLog).length} days (listed day by day)</span>}
          {invoiced > 0 && <span><strong>{formatLineMoney(paid)}</strong> of {formatLineMoney(invoiced)} paid</span>}
          {social && <span>{hasEndingStats(accounts) ? 'Ending stats are in' : <strong style={{ color: '#fd6100' }}>Add the ending stats for the growth section</strong>}</span>}
        </div>
        <div className={k.reportFields}>
          {invoice && offChecklist > 0 && (
            <p className={k.prompt} style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 10, margin: 0 }}>
              {offChecklist} of {invoice.invoice_number}’s items {offChecklist === 1 ? 'isn’t' : 'aren’t'} on the checklist, so {offChecklist === 1 ? 'it' : 'they'}’ll show as in progress.
              <button type="button" className={`${p.btn} ${p.btnSmall}`} disabled={busy} onClick={() => act({ action: 'from_invoice', invoice_id: invoice.id }, 'Added them to the checklist.')}>Add to the checklist</button>
            </p>
          )}
          <label>
            <span className={p.label}>What’s next (shown on the report)</span>
            <textarea className={p.textarea} rows={3} value={report.next} onChange={(e) => setReport({ ...report, next: e.target.value })} />
          </label>
          <label>
            <span className={p.label}>A note from you (optional)</span>
            <textarea className={p.textarea} rows={3} value={report.note} placeholder="Thank you for trusting us with…" onChange={(e) => setReport({ ...report, note: e.target.value })} />
          </label>
          <label>
            <span className={p.label}>Send to</span>
            <input className={p.input} type="email" value={report.email} onChange={(e) => setReport({ ...report, email: e.target.value })} />
          </label>
          {data.deal?.stage === 'won' && !data.deal.closed_at && othersLeft.length === 0 && (
            <label className={k.check}>
              <input type="checkbox" checked={report.close} onChange={(e) => setReport({ ...report, close: e.target.checked })} />
              Close the deal too (the work is finished): it leaves the pipeline and stays Won
            </label>
          )}
          <div className={k.reportActions}>
            <button type="button" className={p.btn} onClick={previewReport}>Preview PDF</button>
            <button type="button" className={`${p.btn} ${p.btnPrimary}`} disabled={busy || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(report.email.trim())} onClick={sendReport}>
              {busy ? 'Working…' : sentForThis.length ? 'Send it again' : invoice ? `Send the ${invoice.invoice_number} report` : 'Send completion report'}
            </button>
          </div>
        </div>
        {data.reports.length > 0 && (
          <p className={k.sent}>{data.reports.map((r) => `${data.invoices.find((i) => i.id === r.invoice_id)?.invoice_number ?? 'Project'} sent ${formatDate(r.sent_at)}${r.sent_to ? ` to ${r.sent_to}` : ''}`).join(' · ')}. The client can download each from My Projects in their portal.{othersLeft.length > 0 ? ' The project finishes once every invoice has its report.' : ''}</p>
        )}
          </div>
        )}
      </section>}
      </>}
      <Toast toast={toast} />
    </div>
  );
}

/** One social account: platform, handle, the dates, and each stat's start and end with the change. */
function AccountCard({ account, busy, onSave, onDelete }: {
  account: SocialAccount; busy: boolean;
  onSave: (body: { platform: string; handle: string; metrics: Metric[]; start_captured_on: string | null; end_captured_on: string | null }) => void;
  onDelete: () => void;
}) {
  const [platform, setPlatform] = useState(account.platform);
  const [handle, setHandle] = useState(account.handle);
  const [startOn, setStartOn] = useState(account.start_captured_on ?? '');
  const [endOn, setEndOn] = useState(account.end_captured_on ?? '');
  const [rows, setRows] = useState(() => (account.metrics.length ? account.metrics : DEFAULT_METRICS).map((m) => ({
    ...m, startText: m.start === null ? '' : String(m.start), endText: m.end === null ? '' : String(m.end),
  })));

  const metrics: Metric[] = rows.map(({ startText, endText, ...m }) => ({ ...m, start: toNum(startText), end: toNum(endText) }));
  const setRow = (i: number, patch: Partial<(typeof rows)[number]>) => setRows((cur) => cur.map((r, j) => (j === i ? { ...r, ...patch } : r)));

  return (
    <div className={k.account}>
      <div className={k.accountHead}>
        <label>
          <span className={p.label}>Platform</span>
          <select className={p.select} value={platform} onChange={(e) => setPlatform(e.target.value)}>
            <option value="">Choose…</option>
            {PLATFORMS.map((pl) => <option key={pl} value={pl}>{pl}</option>)}
          </select>
        </label>
        <label>
          <span className={p.label}>Handle</span>
          <input className={p.input} value={handle} placeholder="@theirbusiness" onChange={(e) => setHandle(e.target.value)} />
        </label>
        <button type="button" className={k.iconBtn} aria-label="Remove this account" onClick={() => { if (window.confirm('Remove this account and its stats?')) onDelete(); }}>×</button>
      </div>
      <div className={k.dates}>
        <label>
          <span className={p.label}>Starting stats taken</span>
          <input type="date" className={p.input} value={startOn} onChange={(e) => setStartOn(e.target.value)} />
        </label>
        <label>
          <span className={p.label}>Ending stats taken</span>
          <input type="date" className={p.input} value={endOn} onChange={(e) => setEndOn(e.target.value)} />
        </label>
      </div>
      <table className={k.metrics}>
        <thead><tr><th>Stat</th><th>Start</th><th>End</th><th>Change</th><th /></tr></thead>
        <tbody>
          {rows.map((r, i) => {
            const m = metrics[i];
            const g = growth(m);
            return (
              <tr key={i}>
                <td><input className={p.input} value={r.label} aria-label="Stat" onChange={(e) => setRow(i, { label: e.target.value })} /></td>
                <td><input className={p.input} inputMode="decimal" value={r.startText} placeholder={r.unit === '%' ? '%' : '0'} aria-label={`${r.label} at the start`}
                  onChange={(e) => setRow(i, { startText: e.target.value })} onFocus={() => { if (!startOn) setStartOn(today()); }} /></td>
                <td><input className={p.input} inputMode="decimal" value={r.endText} placeholder={r.unit === '%' ? '%' : '0'} aria-label={`${r.label} at the end`}
                  onChange={(e) => setRow(i, { endText: e.target.value })} onFocus={() => { if (!endOn) setEndOn(today()); }} /></td>
                <td className={!g || g.diff === 0 ? k.flat : g.diff > 0 ? k.up : k.down}>{changeText(m)}</td>
                <td><button type="button" className={k.iconBtn} aria-label={`Remove ${r.label}`} onClick={() => setRows((cur) => cur.filter((_, j) => j !== i))}>×</button></td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <div className={k.accountActions}>
        <button type="button" className={`${p.btn} ${p.btnSmall}`} onClick={() => setRows((cur) => [...cur, { key: `custom_${Date.now()}`, label: 'New stat', unit: '', start: null, end: null, startText: '', endText: '' }])}>+ Add a stat</button>
        <button type="button" className={`${p.btn} ${p.btnSmall} ${p.btnPrimary}`} disabled={busy}
          onClick={() => onSave({ platform, handle, metrics, start_captured_on: startOn || null, end_captured_on: endOn || null })}>Save account</button>
      </div>
    </div>
  );
}
