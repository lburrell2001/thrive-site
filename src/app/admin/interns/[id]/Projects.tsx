'use client';

// An intern's projects (101): what each one is, when it's due, where its
// agreement stands and what's left to pay. An agreement or payment started
// here is filled in from the project.

import { useState } from 'react';
import p from '../../proposals/proposals.module.css';
import w from '../../crm/workspace.module.css';
import s from '../interns.module.css';
import { apiSend, formatDate, formatMoneyCents } from '../../proposals/adminApi';
import { useCrm } from '../../crm/CrmContext';
import {
  PROJECT_STATUSES, PROJECT_STATUS_LABEL, centsFrom, dallasDay, projectAgreement, projectMoney,
  type ClientProject, type Intern, type InternAgreement, type InternPayment, type InternProject,
} from '@/lib/interns';
import { Dialog } from '../Dialog';
import { CreateAgreement } from './CreateAgreement';
import { PaymentForm } from './Payments';

const PILL: Record<InternProject['status'], string> = { planned: w.pillMuted, in_progress: w.pillBlue, done: w.pillClient };
type Open = { kind: 'edit'; project: InternProject | null } | { kind: 'agreement' | 'payment'; project: InternProject };

export function Projects({ intern, projects, clientProjects, agreements, payments, reload }: {
  intern: Intern; projects: InternProject[]; clientProjects: ClientProject[]; agreements: InternAgreement[]; payments: InternPayment[]; reload: () => Promise<void>;
}) {
  const { notify } = useCrm();
  const [open, setOpen] = useState<Open | null>(null);
  const [busy, setBusy] = useState(false);
  const base = `/api/interns/${intern.id}`;
  const small = `${p.btn} ${p.btnSmall}`;

  async function run(what: () => Promise<unknown>, done: string) {
    if (busy) return;
    setBusy(true);
    try { await what(); await reload(); notify(done); } catch (e) { notify(e instanceof Error ? e.message : 'Could not do that', 'error'); }
    setBusy(false);
  }
  const saved = async () => { setOpen(null); notify('Saved.'); await reload(); };

  return (
    <section className={w.card} aria-labelledby="projects-title">
      <div className={w.cardHead}>
        <h2 id="projects-title" className={w.cardTitle}>Projects</h2>
        <button type="button" className={`${small} ${s.push}`} onClick={() => setOpen({ kind: 'edit', project: null })}>+ Add project</button>
      </div>
      {projects.length === 0 && <p className={w.empty}>No projects yet. Add one, then create its agreement from here.</p>}
      {projects.map((x) => {
        const money = projectMoney(x, payments);
        const a = projectAgreement(x.id, agreements);
        const link = clientProjects.find((c) => c.id === x.portal_project_id);
        const late = x.status !== 'done' && !!x.due_date && x.due_date < dallasDay();
        return (
          <div key={x.id} className={s.entry}>
            <div className={s.line}>
              <strong>{x.name}</strong>
              <span className={`${w.pill} ${PILL[x.status]}`}>{PROJECT_STATUS_LABEL[x.status]}</span>
              {late && <span className={`${w.pill} ${w.pillProspect}`}>Past due</span>}
              <span className={`${w.pill} ${a?.status === 'signed' ? w.pillClient : a?.ready ? w.pillProspect : a?.status === 'sent' ? w.pillBlue : w.pillMuted}`}>
                {!a ? 'No agreement' : a.status === 'draft' ? 'Agreement draft' : a.status === 'signed' ? 'Agreement signed' : a.ready ? 'Your turn to sign' : 'Agreement sent'}
              </span>
            </div>
            <div className={`${w.muted} ${s.small}`}>
              {[link && `For ${link.client}: ${link.name}`, x.start_date && `Starts ${formatDate(x.start_date)}`, x.due_date && `Due ${formatDate(x.due_date)}`].filter(Boolean).join(' · ') || 'No dates yet'}
            </div>
            {x.scope && <div className={s.small} style={{ whiteSpace: 'pre-line' }}>{x.scope}</div>}
            <div className={s.small}>
              {[
                x.fee_cents == null ? 'No fee set' : x.fee_cents ? `Fee ${formatMoneyCents(x.fee_cents)}` : 'Unpaid project',
                (x.fee_cents || money.paid > 0) && `${formatMoneyCents(money.paid)} paid`,
                money.pending > 0 && `${formatMoneyCents(money.pending)} pending`,
                !!x.fee_cents && (money.left ? `${formatMoneyCents(money.left)} left to pay` : 'Paid in full'),
              ].filter(Boolean).join(' · ')}
              {a?.fee_cents != null && x.fee_cents != null && a.fee_cents !== x.fee_cents && <strong> · The agreement says {formatMoneyCents(a.fee_cents)}</strong>}
            </div>
            <div className={s.actions}>
              {(!a || a.status === 'draft') && <button type="button" className={`${small} ${p.btnPrimary}`} disabled={busy} onClick={() => setOpen({ kind: 'agreement', project: x })}>{a ? 'Open draft' : 'Create agreement'}</button>}
              <button type="button" className={small} disabled={busy} onClick={() => setOpen({ kind: 'payment', project: x })}>Add payment</button>
              {x.status !== 'done' && (
                <button type="button" className={small} disabled={busy} onClick={() => { const { id, ...rest } = x; void run(() => apiSend(`${base}/projects/${id}`, 'PATCH', { ...rest, status: 'done' }), 'Marked done.'); }}>Mark done</button>
              )}
              <button type="button" className={small} disabled={busy} onClick={() => setOpen({ kind: 'edit', project: x })}>Edit</button>
              <button type="button" className={`${small} ${p.btnDanger}`} disabled={busy} onClick={() => {
                if (confirm(`Delete “${x.name}”? Its agreements and payments stay on this page.`)) void run(() => apiSend(`${base}/projects/${x.id}`, 'DELETE'), 'Deleted.');
              }}>Delete</button>
            </div>
          </div>
        );
      })}

      {open?.kind === 'edit' && (
        <Dialog title={open.project ? 'Edit Project' : 'Add A Project'} onClose={() => setOpen(null)}>
          <ProjectForm project={open.project} clientProjects={clientProjects} onCancel={() => setOpen(null)} onSave={async (v) => {
            await apiSend(`${base}/projects${open.project ? `/${open.project.id}` : ''}`, open.project ? 'PATCH' : 'POST', v);
            await saved();
          }} />
        </Dialog>
      )}
      {open?.kind === 'payment' && (
        <Dialog title="Add A Payment" onClose={() => setOpen(null)}>
          <PaymentForm payment={null} projects={projects} forProject={{ id: open.project.id, cents: projectMoney(open.project, payments).open }}
            onCancel={() => setOpen(null)} onSave={async (v) => { await apiSend(`${base}/payments`, 'POST', v); await saved(); }} />
        </Dialog>
      )}
      {open?.kind === 'agreement' && (() => {
        const a = projectAgreement(open.project.id, agreements);
        return (
          <CreateAgreement intern={intern} draft={a?.status === 'draft' ? a : null} project={open.project} projects={projects} agreements={agreements} payments={payments}
            onClose={() => { setOpen(null); void reload(); }} onDone={(m) => { setOpen(null); notify(m); void reload(); }} />
        );
      })()}
    </section>
  );
}

function ProjectForm({ project, clientProjects, onSave, onCancel }: {
  project: InternProject | null; clientProjects: ClientProject[]; onSave: (v: Omit<InternProject, 'id'>) => Promise<void>; onCancel: () => void;
}) {
  const [fee, setFee] = useState(project?.fee_cents == null ? '' : (project.fee_cents / 100).toFixed(2).replace(/\.00$/, ''));
  const [v, setV] = useState({
    name: project?.name ?? '', scope: project?.scope ?? '', start_date: project?.start_date ?? '', due_date: project?.due_date ?? '',
    status: project?.status ?? 'planned' as InternProject['status'], portal_project_id: project?.portal_project_id ?? '',
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const set = (patch: Partial<typeof v>) => setV((c) => ({ ...c, ...patch }));
  const choices = clientProjects.filter((c) => !c.archived || c.id === project?.portal_project_id);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    const fee_cents = fee.trim() ? centsFrom(fee) : null;
    if (fee.trim() && fee_cents === null) return setError('Type the fee like 250 or 250.00, or 0 if it’s unpaid');
    setBusy(true); setError('');
    try {
      await onSave({ ...v, fee_cents, start_date: v.start_date || null, due_date: v.due_date || null, portal_project_id: v.portal_project_id || null });
    } catch (err) { setError(err instanceof Error ? err.message : 'Could not save'); setBusy(false); }
  }

  return (
    <form onSubmit={submit}>
      <div className={s.fields}>
        <label className={`${p.field} ${s.wide}`}><span className={p.label}>Client project (optional)</span>
          <select className={p.select} value={v.portal_project_id} onChange={(e) => {
            const pick = clientProjects.find((c) => c.id === e.target.value);
            // Its name fills in, unless you've typed your own.
            const own = v.name && !clientProjects.some((c) => c.name === v.name);
            set({ portal_project_id: e.target.value, ...(pick && !own ? { name: pick.name.slice(0, 160) } : {}) });
          }}>
            <option value="">None, it’s in-house</option>
            {choices.map((c) => <option key={c.id} value={c.id}>{c.client}: {c.name}</option>)}
          </select>
          <span className={p.hint}>Only you see this link. The client doesn’t.</span></label>
        <label className={`${p.field} ${s.wide}`}><span className={p.label}>Project name</span>
          <input className={p.input} value={v.name} maxLength={160} required onChange={(e) => set({ name: e.target.value })} /></label>
        <label className={`${p.field} ${s.wide}`}><span className={p.label}>What they’ll do</span>
          <textarea className={p.textarea} value={v.scope} maxLength={6000} rows={5} onChange={(e) => set({ scope: e.target.value })} />
          <span className={p.hint}>This fills in the agreement. Start a line with “- ” for a list.</span></label>
        <label className={p.field}><span className={p.label}>Fee</span>
          <input className={p.input} inputMode="decimal" placeholder="$250, or 0 if it’s unpaid" value={fee} onChange={(e) => setFee(e.target.value)} /></label>
        <label className={p.field}><span className={p.label}>Status</span>
          <select className={p.select} value={v.status} onChange={(e) => set({ status: e.target.value as InternProject['status'] })}>
            {PROJECT_STATUSES.map((x) => <option key={x} value={x}>{PROJECT_STATUS_LABEL[x]}</option>)}
          </select></label>
        <label className={p.field}><span className={p.label}>Start date</span>
          <input className={p.input} type="date" value={v.start_date} onChange={(e) => set({ start_date: e.target.value })} /></label>
        <label className={p.field}><span className={p.label}>Due date</span>
          <input className={p.input} type="date" value={v.due_date} onChange={(e) => set({ due_date: e.target.value })} /></label>
      </div>
      {error && <p className={s.error} role="alert">{error}</p>}
      <div className={s.actions}>
        <button type="submit" className={`${p.btn} ${p.btnPrimary}`} disabled={busy}>{busy ? 'Saving…' : project ? 'Save' : 'Add project'}</button>
        <button type="button" className={p.btn} disabled={busy} onClick={onCancel}>Cancel</button>
      </div>
    </form>
  );
}
