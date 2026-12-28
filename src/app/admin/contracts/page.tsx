'use client';

// Sales → Contracts (migration 078). Contracts: every agreement sent, waiting
// or signed, with View (the full text and how it was signed), Remind, Copy
// link, Send fresh and Cancel. Templates: the Client Services Agreement and the
// Subcontractor Agreement, edited here; contracts already sent keep the
// wording they went out with. Accepting an estimate sends one automatically.

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import p from '../proposals/proposals.module.css';
import w from '../crm/workspace.module.css';
import { apiGet, apiSend } from '../proposals/adminApi';
import { useCrm } from '../crm/CrmContext';
import { ReminderDialog } from '../ReminderDialog';
import { Markdown } from '@/lib/miniMarkdown';
import { INTERN_PLACEHOLDERS, PLACEHOLDERS, STATUS_LABEL, TEMPLATE_LABEL, type ContractKind, type ContractStatus, type TemplateKind } from '@/lib/contracts';
import type { ReminderPreview, ReminderResult } from '@/lib/reminders';

type Row = {
  id: string; kind: ContractKind; crm_contact_id: string | null; estimate_id: string | null; client_name: string | null; email: string | null;
  title: string; template_version: number; status: ContractStatus; sent_at: string; signed_at: string | null; signed_name: string | null;
  estimate_number: string | null; held_invoices: number;
};
type Template = { kind: TemplateKind; title: string; body: string; version: number; updated_at: string };
type Full = Row & { body: string; signed_ip: string | null; signed_user_agent: string | null; signature_hash: string | null };
type Tab = 'contracts' | 'templates';

const day = (s: string) => new Date(s).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
const PILL: Record<ContractStatus, { bg: string; fg: string }> = {
  sent: { bg: '#fd6100', fg: '#fff' }, signed: { bg: '#0cf574', fg: '#0a0a0a' }, void: { bg: '#0a0a0a', fg: '#fff' },
};

export default function ContractsPage() {
  const { notify, openContact, version } = useCrm();
  const [tab, setTab] = useState<Tab>('contracts');
  const [rows, setRows] = useState<Row[] | null>(null);
  const [templates, setTemplates] = useState<Template[]>([]);
  const [ready, setReady] = useState(true);
  const [error, setError] = useState('');
  const [viewing, setViewing] = useState<{ c: Full; url: string | null } | null>(null);
  const [reminding, setReminding] = useState<Row | null>(null);
  const [busy, setBusy] = useState('');
  const [showOld, setShowOld] = useState(false);

  const [tick, setTick] = useState(0);
  const reload = useCallback(() => setTick((t) => t + 1), []);
  useEffect(() => {
    let off = false;
    apiGet<{ contracts: Row[]; templates: Template[]; ready: boolean }>('/api/contracts')
      .then((r) => { if (!off) { setRows(r.contracts); setTemplates(r.templates); setReady(r.ready); setError(''); } })
      .catch((e) => { if (!off) { setRows([]); setError(e instanceof Error ? e.message : 'Could not load'); } });
    return () => { off = true; };
  }, [tick, version]);

  const view = useCallback(async (id: string) => {
    try {
      const r = await apiGet<{ contract: Full; url: string | null }>(`/api/contracts/${id}`);
      setViewing({ c: r.contract, url: r.url });
    } catch (e) { notify(e instanceof Error ? e.message : 'Could not open it', 'error'); }
  }, [notify]);

  // ?id= from the "Signed" email/text opens that contract.
  useEffect(() => {
    const linked = new URLSearchParams(window.location.search).get('id');
    if (!linked) return;
    apiGet<{ contract: Full; url: string | null }>(`/api/contracts/${linked}`)
      .then((r) => setViewing({ c: r.contract, url: r.url }))
      .catch(() => undefined);
  }, []);

  async function act(r: Row, action: 'fresh' | 'cancel') {
    const msg = action === 'fresh'
      ? `Send ${r.client_name ?? 'them'} a fresh ${r.title} from the current template?${r.status === 'sent' ? ' The one waiting now is replaced.' : ' Their signed one stays until they sign the new one.'}`
      : `Cancel the ${r.title} waiting on ${r.client_name ?? 'them'}? Any invoice waiting on it can be paid straight away.`;
    if (!confirm(msg)) return;
    setBusy(r.id);
    try {
      await apiSend(`/api/contracts/${r.id}`, 'POST', { action });
      notify(action === 'fresh' ? 'Fresh copy sent.' : 'Cancelled.');
      reload();
    } catch (e) { notify(e instanceof Error ? e.message : 'Could not do that', 'error'); }
    setBusy('');
  }

  async function copyLink(id: string) {
    try {
      const r = await apiGet<{ url: string | null }>(`/api/contracts/${id}`);
      if (!r.url) throw new Error('No page to sign it on (its estimate is gone)');
      await navigator.clipboard.writeText(r.url);
      notify('Link copied.');
    } catch (e) { notify(e instanceof Error ? e.message : 'Could not copy', 'error'); }
  }

  const waiting = rows?.filter((r) => r.status === 'sent') ?? [];
  const signed = rows?.filter((r) => r.status === 'signed') ?? [];
  const shown = rows?.filter((r) => showOld || r.status !== 'void') ?? [];

  return (
    <div className={w.page}>
      <div className={w.head}>
        <div>
          <h1 className={w.title}>Contracts</h1>
          <p className={w.sub}>When a client accepts an estimate, they get your agreement in its own email and sign it on the estimate page. Each client signs once. Pay stays locked until they do.</p>
        </div>
      </div>

      {!ready && (
        <div className={w.card} style={{ padding: 16, background: '#fd6100', color: '#fff' }}>
          Run migration <strong>078_contracts.sql</strong> in Supabase to turn contracts on. Until then, accepting an estimate works as before.
        </div>
      )}

      <div className={w.tabs} role="tablist">
        {(['contracts', 'templates'] as Tab[]).map((t) => (
          <button key={t} type="button" role="tab" aria-selected={tab === t} className={`${w.tab} ${tab === t ? w.tabOn : ''}`} onClick={() => setTab(t)}>
            {t === 'contracts' ? `Contracts${waiting.length ? ` (${waiting.length} to sign)` : ''}` : 'Templates'}
          </button>
        ))}
      </div>

      {tab === 'contracts' && (
        <div style={{ display: 'grid', gap: 12 }}>
          {error && <p style={{ color: 'var(--a-danger)', margin: 0 }}>{error}</p>}
          {rows && rows.length > 0 && (
            <div className={w.statRow}>
              <div className={w.stat}><p className={w.statLabel}>Waiting to sign</p><p className={w.statValue}>{waiting.length}</p>
                <p className={w.statNote}>{waiting.reduce((t, r) => t + r.held_invoices, 0)} invoices locked</p></div>
              <div className={w.stat}><p className={w.statLabel}>Signed</p><p className={w.statValue}>{signed.length}</p></div>
            </div>
          )}
          {rows === null && <p className={w.muted}>Loading…</p>}
          {rows && rows.length === 0 && ready && (
            <div className={w.card} style={{ padding: 20 }}>
              <p style={{ margin: 0 }}>No contracts yet. The first one goes out when a client accepts an estimate (or signs a proposal).</p>
            </div>
          )}
          {shown.map((r) => (
            <div key={r.id} className={w.card} style={{ padding: '14px 16px', display: 'grid', gap: 8 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                {r.crm_contact_id
                  ? <button type="button" onClick={() => openContact(r.crm_contact_id!)} style={{ all: 'unset', cursor: 'pointer', fontWeight: 700, fontSize: 15 }}>{r.client_name ?? r.email ?? 'Client'}</button>
                  : <strong style={{ fontSize: 15 }}>{r.client_name ?? r.email ?? 'Client'}</strong>}
                <span style={{ fontSize: 11, fontWeight: 700, padding: '2px 8px', borderRadius: 999, background: PILL[r.status].bg, color: PILL[r.status].fg }}>{STATUS_LABEL[r.status]}</span>
                <span className={w.muted} style={{ fontSize: 13 }}>{r.title}</span>
              </div>
              <div className={w.muted} style={{ fontSize: 13 }}>
                {[
                  `Sent ${day(r.sent_at)}`,
                  r.estimate_number && `with ${r.estimate_number}`,
                  r.signed_at && `signed by ${r.signed_name} ${day(r.signed_at)}`,
                  r.status === 'sent' && r.held_invoices > 0 && `${r.held_invoices === 1 ? '1 invoice' : `${r.held_invoices} invoices`} locked until signed`,
                  `template v${r.template_version}`,
                ].filter(Boolean).join(' · ')}
              </div>
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                <button type="button" className={`${p.btn} ${p.btnSmall} ${p.btnPrimary}`} onClick={() => view(r.id)}>View</button>
                {r.status === 'sent' && <button type="button" className={`${p.btn} ${p.btnSmall}`} onClick={() => setReminding(r)}>Remind</button>}
                {r.status !== 'void' && <button type="button" className={`${p.btn} ${p.btnSmall}`} onClick={() => copyLink(r.id)}>Copy link</button>}
                {r.estimate_id && <Link className={`${p.btn} ${p.btnSmall}`} href={`/admin/invoices?estimate=${r.estimate_id}`}>Estimate</Link>}
                {r.status !== 'void' && <button type="button" className={`${p.btn} ${p.btnSmall}`} disabled={busy === r.id} onClick={() => act(r, 'fresh')}>Send fresh</button>}
                {r.status === 'sent' && <button type="button" className={`${p.btn} ${p.btnSmall} ${p.btnDanger}`} disabled={busy === r.id} onClick={() => act(r, 'cancel')}>Cancel</button>}
              </div>
            </div>
          ))}
          {rows && rows.some((r) => r.status === 'void') && (
            <button type="button" className={`${p.btn} ${p.btnSmall}`} style={{ justifySelf: 'start' }} onClick={() => setShowOld((v) => !v)}>
              {showOld ? 'Hide replaced and cancelled' : 'Show replaced and cancelled'}
            </button>
          )}
        </div>
      )}

      {tab === 'templates' && <Templates templates={templates} ready={ready} onSaved={reload} notify={notify} />}

      {viewing && (
        <div role="dialog" aria-modal="true" aria-label={viewing.c.title} onClick={(e) => { if (e.target === e.currentTarget) setViewing(null); }}
          style={{ position: 'fixed', inset: 0, background: 'rgba(10,10,10,.55)', zIndex: 80, display: 'grid', placeItems: 'start center', overflowY: 'auto', padding: '40px 16px' }}>
          <div className={w.card} style={{ maxWidth: 760, width: '100%', padding: 'clamp(18px, 4vw, 36px)', display: 'grid', gap: 14 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <span style={{ fontSize: 11, fontWeight: 700, padding: '2px 8px', borderRadius: 999, background: PILL[viewing.c.status].bg, color: PILL[viewing.c.status].fg }}>{STATUS_LABEL[viewing.c.status]}</span>
              <span className={w.muted} style={{ fontSize: 13 }}>{viewing.c.client_name ?? viewing.c.email}</span>
              <span style={{ marginLeft: 'auto', display: 'flex', gap: 6 }}>
                {viewing.url && <a className={`${p.btn} ${p.btnSmall}`} href={viewing.url} target="_blank" rel="noreferrer">Their page ↗</a>}
                <button type="button" className={`${p.btn} ${p.btnSmall}`} onClick={() => setViewing(null)}>Close</button>
              </span>
            </div>
            <h2 style={{ margin: 0, fontSize: 28, fontWeight: 700, letterSpacing: '-0.08em' }}>{viewing.c.title}</h2>
            <div style={{ fontSize: 14.5, lineHeight: 1.6 }}><Markdown source={viewing.c.body} /></div>
            <div style={{ borderTop: `2px solid ${viewing.c.signed_at ? '#0cf574' : '#fd6100'}`, paddingTop: 14, fontSize: 13.5, display: 'grid', gap: 4 }}>
              {viewing.c.signed_at ? (<>
                <div><strong>Signed by:</strong> {viewing.c.signed_name}</div>
                <div><strong>When:</strong> {new Date(viewing.c.signed_at).toLocaleString('en-US', { timeZone: 'America/Chicago', dateStyle: 'long', timeStyle: 'short' })} (Dallas)</div>
                {viewing.c.signed_ip && <div><strong>From:</strong> {viewing.c.signed_ip}</div>}
                {viewing.c.signed_user_agent && <div className={w.muted} style={{ fontSize: 12 }}>{viewing.c.signed_user_agent}</div>}
                {viewing.c.signature_hash && <div className={w.muted} style={{ fontSize: 12, wordBreak: 'break-all' }}>Fingerprint (sha256 of the text, name and time): {viewing.c.signature_hash}</div>}
              </>) : <div>Not signed yet. Sent {day(viewing.c.sent_at)}{viewing.c.email ? ` to ${viewing.c.email}` : ''}.</div>}
            </div>
          </div>
        </div>
      )}

      {reminding && (
        <ReminderDialog
          key={reminding.id}
          title={`Remind about the ${reminding.title}`}
          loadPreview={() => apiSend<ReminderPreview>('/api/admin', 'POST', { action: 'reminder_preview', target: { kind: 'contract', id: reminding.id } })}
          send={(input) => apiSend<ReminderResult>('/api/admin', 'POST', { action: 'send_reminder', target: { kind: 'contract', id: reminding.id }, channels: input.channels, note: input.note })}
          onClose={() => setReminding(null)}
          onSent={reload}
        />
      )}
    </div>
  );
}

function Templates({ templates, ready, onSaved, notify }: { templates: Template[]; ready: boolean; onSaved: () => void; notify: (m: string, k?: 'ok' | 'error') => void }) {
  const [kind, setKind] = useState<TemplateKind>('client');
  const current = templates.find((t) => t.kind === kind);
  const [draft, setDraft] = useState<{ title: string; body: string } | null>(null);
  const [preview, setPreview] = useState(false);
  const [saving, setSaving] = useState(false);
  const title = draft?.title ?? current?.title ?? TEMPLATE_LABEL[kind];
  const body = draft?.body ?? current?.body ?? '';
  const dirty = !!draft && (draft.title !== current?.title || draft.body !== current?.body);

  function pick(k: TemplateKind) {
    if (dirty && !confirm('Leave without saving your changes?')) return;
    setKind(k); setDraft(null); setPreview(false);
  }

  async function save() {
    setSaving(true);
    try {
      await apiSend('/api/contracts', 'PUT', { kind, title, body });
      notify('Saved. New contracts use this wording.');
      setDraft(null);
      onSaved();
    } catch (e) { notify(e instanceof Error ? e.message : 'Could not save', 'error'); }
    setSaving(false);
  }

  if (!ready) return <p className={w.muted}>The templates appear once migration 078 is applied.</p>;
  return (
    <div style={{ display: 'grid', gap: 12 }}>
      <div className={w.chips}>
        {(['client', 'subcontract', 'intern', 'intern_consent'] as TemplateKind[]).filter((k) => !k.startsWith('intern') || templates.some((t) => t.kind === k)).map((k) => (
          <button key={k} type="button" className={`${w.chip} ${kind === k ? w.chipOn : ''}`} onClick={() => pick(k)}>{TEMPLATE_LABEL[k]}</button>
        ))}
      </div>
      <p className={w.muted} style={{ margin: 0, fontSize: 13 }}>
        {kind === 'client'
          ? 'Sent to clients when they accept their first estimate.'
          : kind === 'intern' ? 'Filled in from an intern’s page (Interns → Create agreement).'
          : kind === 'intern_consent' ? 'Added to the end of the intern agreement when they’re under 18. Their parent or guardian signs it.'
          : 'Sent instead on deals marked as subcontract work (Sales → Subcontracts): the prime signs it.'}
        {current ? ` Version ${current.version}, saved ${day(current.updated_at)}.` : ''} Contracts already sent keep the wording they went out with. {kind.startsWith('intern') ? 'To send new wording, cancel the agreement on the intern’s page and create another.' : 'To send the new wording to someone, use Send fresh on the Contracts tab.'}
      </p>
      <div className={w.card} style={{ padding: 16, display: 'grid', gap: 10 }}>
        <label className={p.field}>
          <span className={p.label}>Title</span>
          <input className={p.input} value={title} onChange={(e) => setDraft({ title: e.target.value, body })} />
        </label>
        <div style={{ display: 'flex', gap: 6 }}>
          <button type="button" className={`${w.chip} ${!preview ? w.chipOn : ''}`} onClick={() => setPreview(false)}>Edit</button>
          <button type="button" className={`${w.chip} ${preview ? w.chipOn : ''}`} onClick={() => setPreview(true)}>Preview</button>
        </div>
        {preview
          ? <div style={{ fontSize: 14.5, lineHeight: 1.6, border: '1px solid var(--a-border)', borderRadius: 14, padding: 18 }}><Markdown source={body} /></div>
          : <textarea className={p.textarea} value={body} onChange={(e) => setDraft({ title, body: e.target.value })} rows={28} style={{ fontSize: 14, lineHeight: 1.55 }} />}
        <p className={w.muted} style={{ margin: 0, fontSize: 12.5 }}>
          <strong>### </strong>starts a heading, <strong>**bold**</strong>, a blank line starts a new paragraph, lines starting “- ” make a list. Fill-ins:{' '}
          {(kind.startsWith('intern') ? INTERN_PLACEHOLDERS : PLACEHOLDERS).map((ph, i) => <span key={ph.key} title={ph.help}>{i ? ', ' : ''}<code>{`{{${ph.key}}}`}</code></span>)} (hover for what each becomes).
        </p>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
          <button type="button" className={`${p.btn} ${p.btnPrimary}`} disabled={!dirty || saving} onClick={save}>{saving ? 'Saving…' : 'Save'}</button>
          {dirty && <button type="button" className={p.btn} onClick={() => setDraft(null)}>Discard changes</button>}
        </div>
      </div>
      <p className={w.muted} style={{ margin: 0, fontSize: 12.5 }}>This starting wording is a plain-English draft, not legal advice. Have a Texas business lawyer read it before you rely on it.</p>
    </div>
  );
}
