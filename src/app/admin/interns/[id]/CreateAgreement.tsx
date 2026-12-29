'use client';

// Writing an agreement from the template: scope, fee and dates filled in from
// what's known and editable, the PDF to check, and the addresses it goes to in
// plain sight before Send. The server works those out for itself.

import { useState } from 'react';
import p from '../../proposals/proposals.module.css';
import w from '../../crm/workspace.module.css';
import s from '../interns.module.css';
import { apiSend } from '../../proposals/adminApi';
import { SIGNER_LABEL, agreementSigners, centsFrom, defaultCover, type Intern, type InternAgreement, type InternPayment, type InternProject } from '@/lib/interns';
import { Dialog } from '../Dialog';
import { openInTab } from './openInTab';

export type Sent = { to: string[]; missed: string[] };
export const sentText = (r: Sent) => `Sent to ${r.to.join(' and ')}.${r.missed.length ? ` The email to ${r.missed.join(' and ')} didn’t send: check the address, then use Send again.` : ''}`;

const money = (cents: number | null | undefined) => (cents == null ? '' : (cents / 100).toFixed(2).replace(/\.00$/, ''));

/** The name goes on top of what they'll do, so the agreement says which project it is. */
const fromProject = (x: InternProject) => ({ scope: [x.name, x.scope].filter(Boolean).join('\n'), fee_cents: x.fee_cents, start_date: x.start_date, due_date: x.due_date });

export function CreateAgreement({ intern, draft, project, projects, agreements, payments, onClose, onDone }: {
  intern: Intern; draft: InternAgreement | null; /** Started from this project. */ project: InternProject | null; projects: InternProject[]; agreements: InternAgreement[]; payments: InternPayment[];
  onClose: () => void; onDone: (message: string) => void;
}) {
  const signers = agreementSigners(intern);
  const emails = signers.flatMap((x) => x.email ?? []);
  const missing = signers.filter((x) => !x.email);
  const [draftId, setDraftId] = useState(draft?.id ?? null);
  const [v, setV] = useState(() => {
    // A new one starts from a pending payment, else the last agreement, else their role.
    const owed = payments.find((x) => x.status === 'pending');
    const last = agreements.find((a) => a.generated && a.scope);
    const from = draft ?? (project && { ...fromProject(project), cover_message: null }) ?? {
      scope: owed?.project ?? last?.scope ?? intern.role ?? '', fee_cents: owed?.amount_cents ?? last?.fee_cents ?? null,
      start_date: intern.start_date, due_date: null, cover_message: null,
    };
    return {
      project_id: draft ? draft.project_id : project?.id ?? null,
      scope: from.scope ?? '', fee: money(from.fee_cents), start_date: from.start_date ?? '', due_date: from.due_date ?? '',
      cover_message: from.cover_message ?? defaultCover(intern.is_minor, intern.name.trim().split(/\s+/)[0]),
    };
  });
  const [busy, setBusy] = useState<'' | 'preview' | 'save' | 'send'>('');
  const [error, setError] = useState('');
  const set = (patch: Partial<typeof v>) => setV((c) => ({ ...c, ...patch }));
  const base = `/api/interns/${intern.id}/agreements`;
  const sameEmail = emails.length === 2 && emails[0] === emails[1];

  function data() {
    const fee_cents = centsFrom(v.fee);
    if (fee_cents === null) throw new Error('Type the fee like 250 or 250.00, or 0 if it’s unpaid');
    if (!v.scope.trim()) throw new Error('Describe the work');
    if (!v.due_date) throw new Error('Pick the due date');
    return { project_id: v.project_id, scope: v.scope, fee_cents, start_date: v.start_date || null, due_date: v.due_date, cover_message: v.cover_message };
  }

  async function save(): Promise<string> {
    const r = await apiSend<{ id: string }>(base, 'POST', { action: 'save_draft', draft_id: draftId, data: data() });
    setDraftId(r.id);
    return r.id;
  }

  async function run(kind: 'preview' | 'save' | 'send', what: () => Promise<void>) {
    if (busy) return;
    setBusy(kind); setError('');
    try { await what(); } catch (e) { setError(e instanceof Error ? e.message : 'Something went wrong'); }
    setBusy('');
  }

  const preview = () => run('preview', () => openInTab(async () => {
    const { pdf } = await apiSend<{ pdf: string }>(base, 'POST', { action: 'preview', data: data() });
    const url = URL.createObjectURL(new Blob([Uint8Array.from(atob(pdf), (c) => c.charCodeAt(0))], { type: 'application/pdf' }));
    setTimeout(() => URL.revokeObjectURL(url), 5 * 60_000);
    return url;
  }));

  const send = () => run('send', async () => {
    data();
    if (missing.length) throw new Error('Add the missing email to their details first.');
    if (!confirm(`Send this agreement to:\n\n${signers.map((x) => `${SIGNER_LABEL[x.kind]}: ${x.name}, ${x.email}`).join('\n')}\n\n${signers.length > 1 ? 'They each sign' : 'They sign'} from their own link, then you sign.`)) return;
    const id = await save();
    const r = await apiSend<Sent>(`${base}/${id}`, 'POST', { action: 'send', to: emails });
    onDone(sentText(r));
  });

  return (
    <Dialog title="Create Agreement" onClose={() => { if (!busy) onClose(); }}>
      <div className={s.goingTo}>
        {signers.length > 1 ? `${intern.name} is under 18, so both of these people sign:` : 'Goes to the intern to sign:'}
        {signers.map((x) => (
          <p key={x.kind} style={{ margin: '8px 0 0' }}>{SIGNER_LABEL[x.kind]}: {x.name}<strong>{x.email ?? 'No email yet'}</strong></p>
        ))}
      </div>
      {missing.length > 0 && (
        <p className={s.warn}>Before you can send this, add {missing.map((x) => (x.kind === 'guardian' ? 'the parent or guardian’s email' : `${intern.name}’s email`)).join(' and ')} under Details → Edit. You can save a draft now.</p>
      )}
      {sameEmail && <p className={s.warn}>The parent or guardian’s email is the same as the intern’s. Both links would go there, so check that’s right before you send.</p>}

      <form onSubmit={(e) => { e.preventDefault(); void send(); }}>
        <div className={s.fields}>
          {projects.length > 0 && (
            <label className={`${p.field} ${s.wide}`}><span className={p.label}>Project</span>
              <select className={p.select} value={v.project_id ?? ''} onChange={(e) => {
                const pick = projects.find((x) => x.id === e.target.value);
                if (!pick) return set({ project_id: null });
                const f = fromProject(pick);
                set({ project_id: pick.id, scope: f.scope, fee: money(f.fee_cents), start_date: f.start_date ?? '', due_date: f.due_date ?? '' });
              }}>
                <option value="">None</option>
                {projects.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
              </select>
              <span className={p.hint}>Picking one replaces the work, fee and dates below with the project’s.</span></label>
          )}
          <label className={`${p.field} ${s.wide}`}><span className={p.label}>The work (scope)</span>
            <textarea className={p.textarea} value={v.scope} maxLength={6000} rows={6} onChange={(e) => set({ scope: e.target.value })} />
            <span className={p.hint}>Start a line with “- ” for a list.</span></label>
          <label className={`${p.field} ${s.wide}`}><span className={p.label}>Fee</span>
            <input className={p.input} inputMode="decimal" placeholder="$250, or 0 if it’s unpaid" value={v.fee} onChange={(e) => set({ fee: e.target.value })} /></label>
          <label className={p.field}><span className={p.label}>Start date (optional)</span>
            <input className={p.input} type="date" value={v.start_date} onChange={(e) => set({ start_date: e.target.value })} /></label>
          <label className={p.field}><span className={p.label}>Due date</span>
            <input className={p.input} type="date" value={v.due_date} onChange={(e) => set({ due_date: e.target.value })} /></label>
          <label className={`${p.field} ${s.wide}`}><span className={p.label}>Message in the email</span>
            <textarea className={p.textarea} value={v.cover_message} maxLength={3000} rows={6} onChange={(e) => set({ cover_message: e.target.value })} /></label>
        </div>
        <p className={w.muted} style={{ fontSize: 12.5, margin: '0 0 14px' }}>
          {signers.length > 1 ? 'They each get their own email with' : 'The email has'} the PDF and a private link to sign online. You sign last, on this page, once {signers.length > 1 ? 'they’ve both' : 'they’ve'} signed. The rest of the wording is in Contracts → Templates.
        </p>
        {error && <p className={s.error} role="alert">{error}</p>}
        <div className={s.actions}>
          <button type="button" className={p.btn} disabled={!!busy} onClick={() => void preview()}>{busy === 'preview' ? 'Making the PDF…' : 'Preview PDF'}</button>
          <button type="button" className={p.btn} disabled={!!busy} onClick={() => void run('save', async () => { await save(); onDone('Draft saved.'); })}>{busy === 'save' ? 'Saving…' : 'Save draft'}</button>
          <button type="button" className={p.btn} disabled={!!busy} onClick={onClose}>Cancel</button>
          <button type="submit" className={`${p.btn} ${p.btnPrimary}`} disabled={!!busy || missing.length > 0} style={{ whiteSpace: 'normal' }}>
            {busy === 'send' ? 'Sending…' : missing.length ? 'Send' : `Send to ${emails.join(' and ')}`}
          </button>
        </div>
      </form>
    </Dialog>
  );
}
