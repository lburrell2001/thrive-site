'use client';

// One intern (migrations 097, 101): projects, agreements and payments, with their details at
// the side. Deleting asks for their name and removes everything.

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import p from '../../proposals/proposals.module.css';
import w from '../../crm/workspace.module.css';
import s from '../interns.module.css';
import { apiGet, apiSend, formatDate } from '../../proposals/adminApi';
import { useCrm } from '../../crm/CrmContext';
import { ENGAGEMENT_LABEL, INTERN_STATUS_LABEL, type ClientProject, type Intern, type InternAgreement, type InternPayment, type InternProject } from '@/lib/interns';
import { Dialog } from '../Dialog';
import { InternForm } from '../InternForm';
import { Agreements } from './Agreements';
import { Payments } from './Payments';
import { Projects } from './Projects';

type Detail = { intern: Intern; payments: InternPayment[]; agreements: InternAgreement[]; projects: InternProject[]; client_projects: ClientProject[] };

export default function InternPage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const { notify } = useCrm();
  const [data, setData] = useState<Detail | null>(null);
  const [error, setError] = useState('');
  const [editing, setEditing] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [typed, setTyped] = useState('');
  const [busy, setBusy] = useState(false);

  const reload = useCallback(async () => {
    try { setData(await apiGet<Detail>(`/api/interns/${id}`)); setError(''); } catch (e) { setError(e instanceof Error ? e.message : 'Could not load'); }
  }, [id]);
  useEffect(() => {
    let off = false;
    apiGet<Detail>(`/api/interns/${id}`)
      .then((d) => { if (!off) setData(d); })
      .catch((e) => { if (!off) setError(e instanceof Error ? e.message : 'Could not load'); });
    return () => { off = true; };
  }, [id]);

  async function remove(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      await apiSend(`/api/interns/${id}`, 'DELETE', { name: typed });
      notify('Deleted.');
      router.push('/admin/interns');
    } catch (err) { notify(err instanceof Error ? err.message : 'Could not delete', 'error'); setBusy(false); }
  }

  const back = <Link href="/admin/interns" className={w.cardLink}>← Interns</Link>;
  if (!data) return <div className={w.page}>{back}<p className={error ? s.error : w.muted} style={{ marginTop: 16 }}>{error || 'Loading…'}</p></div>;
  const i = data.intern;
  const facts: [string, React.ReactNode][] = [
    ['Email', i.email && <a href={`mailto:${i.email}`}>{i.email}</a>],
    ['Phone', i.phone && <a href={`tel:${i.phone}`}>{i.phone}</a>],
    ['Type', ENGAGEMENT_LABEL[i.engagement]],
    ...(i.engagement === 'ongoing' ? [['Start date', i.start_date && formatDate(i.start_date)]] as [string, React.ReactNode][] : []),
    ...(i.is_minor ? [
      ['Parent or guardian', i.guardian_name],
      ['Their email', i.guardian_email && <a href={`mailto:${i.guardian_email}`}>{i.guardian_email}</a>],
      ['Their phone', i.guardian_phone && <a href={`tel:${i.guardian_phone}`}>{i.guardian_phone}</a>],
    ] as [string, React.ReactNode][] : []),
    ['Notes', i.notes],
  ];

  return (
    <div className={w.page}>
      {back}
      <div className={w.head} style={{ marginTop: 10 }}>
        <div>
          <h1 className={w.title}>{i.name}</h1>
          <div className={s.line} style={{ marginTop: 12 }}>
            {i.role && <span>{i.role}</span>}
            <span className={`${w.pill} ${i.status === 'active' ? w.pillClient : w.pillMuted}`}>{INTERN_STATUS_LABEL[i.status]}</span>
            {i.engagement === 'project' && <span className={w.pill}>Project-based</span>}
            {i.is_minor && <span className={w.pill}>Under 18</span>}
          </div>
        </div>
      </div>
      {error && <p className={s.error} role="alert">{error}</p>}

      <div className={s.layout}>
        <div className={s.stack}>
          <Projects intern={i} projects={data.projects} clientProjects={data.client_projects} agreements={data.agreements} payments={data.payments} reload={reload} />
          <Agreements intern={i} projects={data.projects} agreements={data.agreements} payments={data.payments} reload={reload} />
          <Payments internId={i.id} projects={data.projects} payments={data.payments} reload={reload} />
        </div>
        <aside className={w.card}>
          <div className={w.cardHead}>
            <h2 className={w.cardTitle}>Details</h2>
            <button type="button" className={`${p.btn} ${p.btnSmall} ${s.push}`} onClick={() => setEditing(true)}>Edit</button>
          </div>
          <dl className={s.facts}>
            {facts.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value || '—'}</dd></div>)}
          </dl>
          <div className={s.entry}>
            <button type="button" className={`${p.btn} ${p.btnSmall} ${p.btnDanger}`} style={{ justifySelf: 'start' }} onClick={() => { setTyped(''); setDeleting(true); }}>Delete intern…</button>
          </div>
        </aside>
      </div>

      {editing && (
        <Dialog title="Edit Details" onClose={() => setEditing(false)}>
          <InternForm intern={i} onCancel={() => setEditing(false)} onSave={async (v) => {
            await apiSend(`/api/interns/${i.id}`, 'PATCH', v);
            setEditing(false);
            notify('Saved.');
            await reload();
          }} />
        </Dialog>
      )}
      {deleting && (
        <Dialog title="Delete This Intern" onClose={() => { if (!busy) setDeleting(false); }}>
          <form onSubmit={remove}>
            <p style={{ marginTop: 0 }}>This permanently deletes {i.name}’s details, projects, payment records, agreements and files. To keep the records, edit them and set the status to Completed or Inactive instead.</p>
            <label className={p.field}><span className={p.label}>Type their full name to delete</span>
              <input className={p.input} value={typed} autoComplete="off" onChange={(e) => setTyped(e.target.value)} /></label>
            <div className={s.actions}>
              <button type="submit" className={`${p.btn} ${p.btnDanger}`} disabled={busy || !typed.trim()}>{busy ? 'Deleting…' : 'Delete for good'}</button>
              <button type="button" className={p.btn} disabled={busy} onClick={() => setDeleting(false)}>Keep them</button>
            </div>
          </form>
        </Dialog>
      )}
    </div>
  );
}
