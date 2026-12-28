'use client';

// An intern's agreements: written and sent from the template, or filed after
// being signed another way. Files open through links that last five minutes.

import { useState } from 'react';
import p from '../../proposals/proposals.module.css';
import w from '../../crm/workspace.module.css';
import s from '../interns.module.css';
import { apiSend, formatDate, formatMoneyCents } from '../../proposals/adminApi';
import { useCrm } from '../../crm/CrmContext';
import {
  AGREEMENT_STATUS_LABEL, AGREEMENT_TYPES, FILE_MAX, FILE_TYPES, consentMissing, dallasDay,
  type AgreementStatus, type Intern, type InternAgreement, type InternPayment,
} from '@/lib/interns';
import { Dialog } from '../Dialog';
import { CreateAgreement } from './CreateAgreement';
import { openInTab } from './openInTab';

const PILL: Record<AgreementStatus, string> = { draft: w.pillMuted, sent: w.pillBlue, signed: w.pillClient, cancelled: w.pill };

async function uploadSigned(base: string, id: string, file: File) {
  if (!FILE_TYPES[file.type]) throw new Error('Use a PDF, JPG, PNG or WebP file.');
  if (file.size > FILE_MAX) throw new Error('Files can be up to 15 MB.');
  const { signedUrl, path } = await apiSend<{ signedUrl: string; path: string }>(`${base}/${id}`, 'POST', { action: 'upload_url', type: file.type, size: file.size });
  const up = await fetch(signedUrl, { method: 'PUT', headers: { 'Content-Type': file.type }, body: file });
  if (!up.ok) throw new Error('The upload didn’t finish. Please try again.');
  await apiSend(`${base}/${id}`, 'POST', { action: 'attach', path, name: file.name });
}

export function Agreements({ intern, agreements, payments, reload }: { intern: Intern; agreements: InternAgreement[]; payments: InternPayment[]; reload: () => Promise<void> }) {
  const { notify } = useCrm();
  const [writing, setWriting] = useState<InternAgreement | 'new' | null>(null);
  const [filing, setFiling] = useState<InternAgreement | 'new' | null>(null);
  const [busy, setBusy] = useState(false);
  const base = `/api/interns/${intern.id}/agreements`;

  async function run(what: () => Promise<string | void>) {
    if (busy) return;
    setBusy(true);
    try { const done = await what(); if (done) { notify(done); await reload(); } } catch (e) { notify(e instanceof Error ? e.message : 'Could not do that', 'error'); }
    setBusy(false);
  }
  const act = (a: InternAgreement, body: unknown) => apiSend<{ to?: string }>(`${base}/${a.id}`, 'POST', body);
  const open = (a: InternAgreement, which: 'original' | 'signed') => run(() => openInTab(async () => (await apiSend<{ url: string }>(`${base}/${a.id}`, 'POST', { action: 'open', which })).url));

  const small = `${p.btn} ${p.btnSmall}`;
  return (
    <section className={w.card} aria-labelledby="agreements-title">
      <div className={w.cardHead} style={{ flexWrap: 'wrap' }}>
        <h2 id="agreements-title" className={w.cardTitle}>Agreements</h2>
        <span className={`${s.actions} ${s.push}`}>
          <button type="button" className={small} onClick={() => setFiling('new')}>File one already signed</button>
          <button type="button" className={`${small} ${p.btnPrimary}`} onClick={() => setWriting('new')}>Create agreement</button>
        </span>
      </div>
      {consentMissing(intern.is_minor, agreements) && (
        <div className={s.entry}><p className={s.warn} style={{ margin: 0 }}>Under 18, with no signed parent or guardian consent on file.</p></div>
      )}
      {agreements.length === 0 && <p className={w.empty}>No agreements yet.</p>}
      {agreements.map((a) => {
        const minor = a.for_minor || intern.is_minor;
        const expired = a.status === 'sent' && !!a.link_expires_at && new Date(a.link_expires_at) < new Date();
        return (
          <div key={a.id} className={s.entry}>
            <div className={s.line}>
              <strong>{a.agreement_type}</strong>
              <span className={`${w.pill} ${PILL[a.status]}`}>{AGREEMENT_STATUS_LABEL[a.status]}</span>
              {minor && a.status !== 'draft' && a.status !== 'cancelled' && (
                <span className={`${w.pill} ${a.guardian_consent ? w.pillClient : w.pillProspect}`}>{a.guardian_consent ? 'Parent consent on file' : 'No parent consent yet'}</span>
              )}
              {a.status === 'signed' && !a.has_file && <span className={`${w.pill} ${w.pillProspect}`}>No file</span>}
              {expired && <span className={`${w.pill} ${w.pillProspect}`}>Link expired</span>}
            </div>
            <div className={`${w.muted} ${s.small}`}>
              {[
                a.date_sent && `Sent ${formatDate(a.date_sent)}${a.recipient_email ? ` to ${a.recipient_email}${a.recipient_kind === 'guardian' ? ' (parent/guardian)' : ''}` : ''}`,
                a.date_signed && `Signed ${formatDate(a.date_signed)}${a.signed_name ? ` online by ${a.signed_name}` : ''}`,
                a.generated && a.fee_cents != null && (a.fee_cents ? formatMoneyCents(a.fee_cents) : 'Unpaid'),
                a.generated && a.due_date && `Due ${formatDate(a.due_date)}`,
              ].filter(Boolean).join(' · ')}
            </div>
            <div className={s.actions}>
              {a.status === 'draft' && <button type="button" className={`${small} ${p.btnPrimary}`} disabled={busy} onClick={() => setWriting(a)}>Open draft</button>}
              {a.has_file && <button type="button" className={`${small} ${p.btnPrimary}`} disabled={busy} onClick={() => void open(a, 'signed')}>View signed copy</button>}
              {a.has_pdf && <button type="button" className={small} disabled={busy} onClick={() => void open(a, 'original')}>View what was sent</button>}
              {(a.status === 'sent' || a.status === 'signed') && !a.signed_name && (
                <button type="button" className={small} disabled={busy} onClick={() => setFiling(a)}>{a.status === 'sent' ? 'Mark signed / upload' : 'Edit / replace file'}</button>
              )}
              {a.status === 'sent' && a.generated && (
                <>
                  <button type="button" className={small} disabled={busy} onClick={() => {
                    if (confirm(`Send it again to ${a.recipient_email}? The signing link works for another 30 days.`)) void run(async () => `Sent to ${(await act(a, { action: 'send_again' })).to}.`);
                  }}>Send again</button>
                  <button type="button" className={small} disabled={busy} onClick={() => {
                    if (confirm('Cancel this agreement? Its signing link stops working. They aren’t told.')) void run(async () => { await act(a, { action: 'cancel' }); return 'Cancelled.'; });
                  }}>Cancel it</button>
                </>
              )}
              <button type="button" className={`${small} ${p.btnDanger}`} disabled={busy} onClick={() => {
                if (confirm(`Delete this agreement${a.has_file || a.has_pdf ? ' and its files' : ''}? This can’t be undone.`)) void run(async () => { await apiSend(`${base}/${a.id}`, 'DELETE'); return 'Deleted.'; });
              }}>Delete</button>
            </div>
          </div>
        );
      })}

      {writing && (
        <CreateAgreement intern={intern} draft={writing === 'new' ? null : writing} agreements={agreements} payments={payments}
          onClose={() => { setWriting(null); void reload(); }} onDone={(m) => { setWriting(null); notify(m); void reload(); }} />
      )}
      {filing && (
        <FileForm intern={intern} agreement={filing === 'new' ? null : filing} base={base}
          onClose={() => { setFiling(null); void reload(); }} onDone={() => { setFiling(null); notify('Saved.'); void reload(); }} />
      )}
    </section>
  );
}

/** Filing an agreement signed on paper: its dates, consent and the scan. */
function FileForm({ intern, agreement: a, base, onClose, onDone }: { intern: Intern; agreement: InternAgreement | null; base: string; onClose: () => void; onDone: () => void }) {
  // Set once the record is saved, so a failed upload can be retried without filing it twice.
  const [id, setId] = useState(a?.id ?? null);
  const [v, setV] = useState({
    agreement_type: a?.agreement_type ?? AGREEMENT_TYPES[0], status: 'signed' as 'sent' | 'signed',
    date_sent: a?.date_sent ?? '', date_signed: a?.date_signed ?? dallasDay(), guardian_consent: a?.guardian_consent ?? false,
  });
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const minor = a?.for_minor || intern.is_minor;
  const signed = v.status === 'signed';
  const gaps = signed ? [!file && !a?.has_file && 'no signed copy attached', minor && !v.guardian_consent && 'no parent or guardian consent'].filter(Boolean) : [];

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true); setError('');
    try {
      let at = id;
      if (at) await apiSend(`${base}/${at}`, 'PATCH', v);
      else { at = (await apiSend<{ id: string }>(base, 'POST', { action: 'file', data: v })).id; setId(at); }
      if (file) await uploadSigned(base, at, file);
      onDone();
    } catch (err) { setError(err instanceof Error ? err.message : 'Could not save'); setBusy(false); }
  }

  return (
    <Dialog title={a ? 'Signed Copy' : 'File An Agreement'} onClose={() => { if (!busy) onClose(); }}>
      <form onSubmit={submit}>
        <div className={s.fields}>
          <label className={p.field}><span className={p.label}>Type</span>
            <input className={p.input} list="intern-agreement-types" value={v.agreement_type} maxLength={160} disabled={a?.generated} required onChange={(e) => setV({ ...v, agreement_type: e.target.value })} />
            <datalist id="intern-agreement-types">{AGREEMENT_TYPES.map((t) => <option key={t} value={t} />)}</datalist></label>
          <label className={p.field}><span className={p.label}>Status</span>
            <select className={p.select} value={v.status} onChange={(e) => setV({ ...v, status: e.target.value as 'sent' | 'signed' })}>
              <option value="sent">Sent</option><option value="signed">Signed</option>
            </select></label>
          <label className={p.field}><span className={p.label}>Date sent</span>
            <input className={p.input} type="date" value={v.date_sent} onChange={(e) => setV({ ...v, date_sent: e.target.value })} /></label>
          {signed && <label className={p.field}><span className={p.label}>Date signed</span>
            <input className={p.input} type="date" value={v.date_signed} required onChange={(e) => setV({ ...v, date_signed: e.target.value })} /></label>}
          {minor && <label className={`${s.check} ${s.wide}`}>
            <input type="checkbox" checked={v.guardian_consent} onChange={(e) => setV({ ...v, guardian_consent: e.target.checked })} />
            <span>Parent or guardian consent is on file</span></label>}
          <label className={`${p.field} ${s.wide}`}><span className={p.label}>{a?.has_file ? 'Replace the signed copy' : 'Signed copy'}</span>
            <input className={p.input} type="file" accept={Object.keys(FILE_TYPES).join(',')} onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
            <span className={p.hint}>PDF, JPG, PNG or WebP, up to 15 MB. Stored privately.</span></label>
        </div>
        {gaps.length > 0 && <p className={s.warn}>Heads up: {gaps.join(' and ')}. You can still save it.</p>}
        {error && <p className={s.error} role="alert">{error}</p>}
        <div className={s.actions}>
          <button type="submit" className={`${p.btn} ${p.btnPrimary}`} disabled={busy}>{busy ? 'Saving…' : 'Save'}</button>
          <button type="button" className={p.btn} disabled={busy} onClick={onClose}>Cancel</button>
        </div>
      </form>
    </Dialog>
  );
}
