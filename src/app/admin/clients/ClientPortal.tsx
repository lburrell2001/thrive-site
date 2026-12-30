'use client';

// A portal client's work, shown in the contact panel's Client tab (see
// ClientPortal below). Every change goes through the /api/admin actions.
// Styling: the shared admin basics (proposals.module.css, workspace.module.css)
// and the tokens in ../admin.module.css, through the small parts below.

import type { AutopayView } from '@/lib/autopay';
import { useEffect, useState, useCallback, useRef } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import p from '../proposals/proposals.module.css';
import w from '../crm/workspace.module.css';
import { usePortalReminder, lastRemindedLabel } from '../ReminderDialog';
import QuestionnairesSection from './QuestionnairesSection';
import AssetRequestsSection from './AssetRequestsSection';
import ColorPalettesSection from './ColorPalettesSection';
import ProjectIntake from './ProjectIntake';
import PortalSetup from './PortalSetup';
import PortalActivity from './PortalActivity';
import { useCrm } from '../crm/CrmContext';
import { formatPhone } from '@/lib/phone';
import { adminHeaders } from '@/lib/adminSession';
import { depositLabel, dueNow, remainingCents } from '@/lib/invoiceDeposit';

const F = {
  inter: 'var(--a-font)',
};

// ── Colours ────────────────────────────────────────────────────────────────────
const PINK   = '#e50586';
const PURPLE = '#9409ce';
const GREEN  = '#0cf574';
const ORANGE = '#fd6100';
const BLUE   = '#3943b7';
const DARK   = '#141414';

const INPUT: React.CSSProperties = {
  border: '1px solid var(--a-border-strong)', borderRadius: 10, padding: '9px 11px',
  fontFamily: F.inter, fontSize: 13.5, outline: 'none',
  width: '100%', boxSizing: 'border-box', background: '#fff', color: DARK,
};
const SELECT: React.CSSProperties = { ...INPUT, cursor: 'pointer' };
const LABEL: React.CSSProperties = {
  fontFamily: F.inter, fontSize: 12, fontWeight: 600, color: '#555',
  marginBottom: 2, display: 'block',
};

const COLOR_SWATCHES = [PINK, ORANGE, GREEN, BLUE, PURPLE, DARK, '#808080'];

// Brand colours only, text picked for contrast (no pastels).
const STATUS_COLORS: Record<string, { bg: string; color: string }> = {
  due:         { bg: ORANGE, color: DARK },
  paid:        { bg: GREEN, color: DARK },
  overdue:     { bg: PINK, color: '#fff' },
  kickoff:     { bg: BLUE, color: '#fff' },
  in_progress: { bg: PINK, color: '#fff' },
  review:      { bg: ORANGE, color: DARK },
  completed:   { bg: GREEN, color: DARK },
  lost:        { bg: DARK, color: '#fff' }, // its deal was moved to Lost (066)
};

// ── Types ──────────────────────────────────────────────────────────────────────
interface Client { id: string; full_name: string; company_name: string; initials: string; role: string; email?: string | null; phone?: string | null; sms_opt_in?: boolean; sms_opt_in_at?: string | null; welcome_on?: boolean; welcome_done_at?: string | null; billing_address?: string | null; }
interface ReminderLog { id: string; target_type: string; target_id: string | null; email_status: string; sms_status: string; created_at: string; }
interface Stage   { key: string; label: string; }
interface Project { id: string; name: string; kind?: string | null; status: string; progress: number; color: string; stages?: Stage[]; archived?: boolean; crm_deal_id?: string | null; }
interface Invoice { id: string; invoice_number: string; project_name: string; amount_cents: number; invoice_date: string; due_date: string; status: string; subscription_id?: string | null; deposit_cents?: number | null; deposit_due_date?: string | null; deposit_paid_at?: string | null; balance_open?: boolean | null; installments?: unknown; accepted_at?: string | null; accepted_by?: string | null; declined_at?: string | null; decline_reason?: string | null; contract_hold_id?: string | null; }
interface Request { id: string; title: string; type: string; status: string; priority: string; project_name?: string | null; description?: string; created_at?: string; }
interface PortalFile { id: string; name: string; project_name: string; file_url: string; stage?: 'draft' | 'final' | null; unlock_invoice_id?: string | null; preview_url?: string | null; reaction?: 'like' | 'dislike' | null; comments?: { id: string; author: 'client' | 'admin'; body: string; created_at: string }[]; }
// Pages an onboarding step's button can open — only real portal pages (a typed URL once 404'd).
const PORTAL_PAGES: [string, string][] = [
  ['/portal/dashboard', 'Dashboard'], ['/portal/onboarding', 'Onboarding'], ['/portal/progress', 'My Projects'],
  ['/portal/files', 'Files'], ['/portal/invoices', 'Billing'], ['/portal/proposals', 'Proposals'],
  ['/portal/requests', 'Requests'], ['/portal/vault', 'Secure Vault'], ['/portal/settings', 'Settings'],
];
interface OnboardingStep { id: string; step_number: number; title: string; description: string; action_label: string; action_href: string; completed: boolean; }
interface Activity { id: string; text: string; dot_color: string; created_at: string; project_name?: string | null; }
interface Milestone { id: string; project_name: string; title: string; due_date: string; color: string; completed: boolean; }
interface Proposal { id: string; name: string; file_url: string; signed_file_url: string | null; status: string; created_at: string; project_id?: string | null; }
interface Subscription { id: string; client_id: string; project_name: string; invoice_prefix: string; amount_cents: number; day_of_month: number; next_due_date: string; last_generated_date: string | null; status: string; notes: string | null; created_at: string; interval_count: number; interval_unit: 'week' | 'month' | 'year'; }
interface Credential { id: string; project_id: string | null; label: string; category: string; site_url: string; username: string; has_secret: boolean; has_notes: boolean; last_viewed_at: string | null; last_viewed_by: string | null; created_at: string; updated_at: string; }
interface ClientEstimate { id: string; estimate_number: string; title: string; status: string; total_cents: number; issue_date: string; crm_deal_id: string | null; sent_to: string | null; accepted_at: string | null; decline_reason: string | null; }
interface ClientData { autopay?: AutopayView[]; estimates?: ClientEstimate[]; profile: Client | null; projects: Project[]; requests: Request[]; invoices: Invoice[]; files: PortalFile[]; milestones: Milestone[]; onboarding: OnboardingStep[]; activity: Activity[]; proposals: Proposal[]; subscriptions: Subscription[]; credentials: Credential[]; reminders?: ReminderLog[]; }
type Tab = 'profile' | 'projects' | 'money';

// ── Helpers ────────────────────────────────────────────────────────────────────
function fmtAmount(cents: number) { return (cents / 100).toLocaleString('en-US', { style: 'currency', currency: 'USD' }); }
// A date-only value (YYYY-MM-DD) is that day wherever you are, not UTC midnight (which shows the day before in Dallas).
function fmtDate(s: string) { if (!s) return '—'; return new Date(/^\d{4}-\d{2}-\d{2}$/.test(s) ? `${s}T12:00:00` : s).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }); }
type IntervalUnit = 'week' | 'month' | 'year';
function addIntervalClient(dateStr: string, count: number, unit: IntervalUnit): string {
  const d = new Date(dateStr + 'T00:00:00Z');
  if (unit === 'week') {
    d.setUTCDate(d.getUTCDate() + 7 * count);
    return d.toISOString().slice(0, 10);
  }
  const monthsToAdd = unit === 'year' ? 12 * count : count;
  const targetMonthIdx = d.getUTCMonth() + monthsToAdd;
  const targetYear  = d.getUTCFullYear() + Math.floor(targetMonthIdx / 12);
  const normMonth   = ((targetMonthIdx % 12) + 12) % 12;
  const dayInTarget = new Date(Date.UTC(targetYear, normMonth + 1, 0)).getUTCDate();
  const day         = Math.min(d.getUTCDate(), dayInTarget);
  return new Date(Date.UTC(targetYear, normMonth, day)).toISOString().slice(0, 10);
}
const FREQUENCY_PRESETS = [
  { key: 'weekly',      label: 'Weekly',         count: 1, unit: 'week'  as IntervalUnit },
  { key: 'biweekly',    label: 'Every 2 weeks',  count: 2, unit: 'week'  as IntervalUnit },
  { key: 'monthly',     label: 'Monthly',        count: 1, unit: 'month' as IntervalUnit },
  { key: 'bimonthly',   label: 'Every 2 months', count: 2, unit: 'month' as IntervalUnit },
  { key: 'quarterly',   label: 'Quarterly',      count: 3, unit: 'month' as IntervalUnit },
  { key: 'semiannual',  label: 'Every 6 months', count: 6, unit: 'month' as IntervalUnit },
  { key: 'yearly',      label: 'Yearly',         count: 1, unit: 'year'  as IntervalUnit },
];
function intervalLabel(count: number, unit: IntervalUnit): string {
  const preset = FREQUENCY_PRESETS.find(p => p.count === count && p.unit === unit);
  if (preset) return preset.label;
  return `Every ${count} ${unit}${count === 1 ? '' : 's'}`;
}
function extractPrefix(invoiceNumber: string): string {
  const m = invoiceNumber.match(/^([A-Za-z][A-Za-z0-9]*)-\d+$/);
  return m ? m[1] : 'INV';
}
function todayIso(): string {
  return new Date().toISOString().slice(0, 10);
}
function relTime(d: string) {
  const m = Math.floor((Date.now() - new Date(d).getTime()) / 60000);
  if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ago`;
  const days = Math.floor(h / 24);
  return days < 7 ? `${days}d ago` : `${Math.floor(days / 7)}w ago`;
}

// ── Small components ───────────────────────────────────────────────────────────
function Badge({ status }: { status: string }) {
  const s = STATUS_COLORS[status] ?? { bg: '#f5f5f5', color: DARK };
  return (
    <span style={{ fontFamily: F.inter, fontSize: 11.5, fontWeight: 600, background: s.bg, color: s.color, padding: '3px 10px', borderRadius: 999, textTransform: 'capitalize', whiteSpace: 'nowrap' }}>
      {status.replace('_', ' ')}
    </span>
  );
}

function RecurringBadge({ title }: { title?: string }) {
  return (
    <span title={title ?? 'Generated from a recurring schedule'} style={{ fontFamily: F.inter, fontSize: 11, fontWeight: 700, background: GREEN, color: DARK, padding: '3px 10px', borderRadius: 999, whiteSpace: 'nowrap', display: 'inline-flex', alignItems: 'center', gap: 4 }}>
      ↻ Recurring
    </span>
  );
}

function ColorPicker({ value, onChange }: { value: string; onChange: (c: string) => void }) {
  return (
    <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
      {COLOR_SWATCHES.map((c) => (
        <button key={c} type="button" onClick={() => onChange(c)}
          style={{ width: 26, height: 26, borderRadius: '50%', background: c, border: value === c ? `3px solid ${DARK}` : '2px solid transparent', outline: value === c ? '2px solid #fff' : 'none', cursor: 'pointer', padding: 0 }} />
      ))}
    </div>
  );
}

function FormRow({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
      <label style={LABEL}>{label}</label>
      {children}
    </div>
  );
}

function FormGrid({ children }: { children: React.ReactNode }) {
  return <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(180px, 1fr))', gap: 14 }}>{children}</div>;
}

function Divider() { return <div style={{ height: 1, background: 'var(--a-border)', margin: '24px 0' }} />; }

async function directUpload(
  api: (b: Record<string, unknown>) => Promise<Record<string, unknown>>,
  file: File,
  storagePath: string,
  upsert = false,
): Promise<string> {
  const res = await api({ action: 'create_upload_url', path: storagePath, upsert }) as { signedUrl?: string; path?: string; error?: string };
  if (res.error || !res.signedUrl) throw new Error(res.error ?? 'Could not get upload URL');
  const up = await fetch(res.signedUrl, {
    method: 'PUT',
    headers: { 'Content-Type': file.type || 'application/octet-stream' },
    body: file,
  });
  if (!up.ok) throw new Error(`Storage upload failed (${up.status})`);
  return res.path ?? storagePath;
}

function DropZone({ onFile, accept = '.pdf,.doc,.docx,.png,.jpg,.jpeg,.gif,.zip,.csv,.mp4,.mov', maxMB = 20, uploading = false }: {
  onFile: (f: File) => void; accept?: string; maxMB?: number; uploading?: boolean;
}) {
  const [dragging, setDragging] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  function pick(file: File) {
    if (file.size > maxMB * 1024 * 1024) return;
    onFile(file);
  }

  return (
    <div
      onClick={() => !uploading && inputRef.current?.click()}
      onDragOver={(e) => { e.preventDefault(); setDragging(true); }}
      onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setDragging(false); }}
      onDrop={(e) => { e.preventDefault(); setDragging(false); const f = e.dataTransfer.files?.[0]; if (f) pick(f); }}
      style={{
        border: `2px dashed ${dragging ? PINK : '#e5e5e5'}`,
        borderRadius: 10, padding: '20px 16px', textAlign: 'center',
        cursor: uploading ? 'default' : 'pointer',
        background: dragging ? '#ffffff' : '#fafafa',
        transition: 'border-color .15s, background .15s',
        userSelect: 'none',
      }}
    >
      <input ref={inputRef} type="file" accept={accept} style={{ display: 'none' }} disabled={uploading}
        onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) pick(f); }} />
      {uploading ? (
        <p style={{ fontFamily: F.inter, fontSize: 13, color: '#808080', margin: 0 }}>Uploading…</p>
      ) : dragging ? (
        <p style={{ fontFamily: F.inter, fontSize: 13, fontWeight: 700, color: PINK, margin: 0 }}>Drop to upload</p>
      ) : (
        <>
          <p style={{ fontFamily: F.inter, fontSize: 13, fontWeight: 700, color: DARK, margin: '0 0 3px' }}>Drop file here or click to browse</p>
          <p style={{ fontFamily: F.inter, fontSize: 11, color: '#bfbfbf', margin: 0 }}>Max {maxMB} MB</p>
        </>
      )}
    </div>
  );
}

function ErrorMsg({ msg }: { msg: string }) {
  if (!msg) return null;
  return <p style={{ fontFamily: F.inter, fontSize: 13, color: PINK, background: '#ffffff', border: `1px solid #e50586`, borderRadius: 8, padding: '8px 12px', margin: '10px 0 0' }}>{msg}</p>;
}

function SuccessMsg({ msg }: { msg: string }) {
  if (!msg) return null;
  return <p style={{ fontFamily: F.inter, fontSize: 13, color: '#141414', background: '#ffffff', border: `1px solid #0cf574`, borderRadius: 8, padding: '8px 12px', margin: '10px 0 0' }}>{msg}</p>;
}

function Btn({ children, onClick, type = 'button', variant = 'primary', disabled, style, title }: {
  children: React.ReactNode; onClick?: () => void; type?: 'button' | 'submit';
  variant?: 'primary' | 'danger' | 'ghost'; disabled?: boolean; style?: React.CSSProperties; title?: string;
}) {
  // The shared admin buttons: pink for the main action, outlined otherwise.
  const cls = variant === 'primary' ? `${p.btn} ${p.btnPrimary}` : variant === 'danger' ? `${p.btn} ${p.btnDanger}` : p.btn;
  return <button type={type} onClick={onClick} disabled={disabled} title={title} className={cls} style={style}>{children}</button>;
}

function SubSectionHead({ title, action }: { title: string; action?: React.ReactNode }) {
  return (
    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 10 }}>
      <div style={{ fontFamily: F.inter, fontSize: 12.5, fontWeight: 700, color: 'var(--a-muted)' }}>{title}</div>
      {action}
    </div>
  );
}

function SectionHead({ title, action }: { title: string; action?: React.ReactNode }) {
  return (
    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 16 }}>
      <h3 style={{ fontFamily: F.inter, fontSize: 15, fontWeight: 700, color: DARK, margin: 0 }}>{title}</h3>
      {action}
    </div>
  );
}

// ── Main component ─────────────────────────────────────────────────────────────
/** One /api/admin action; errors come back as { error } rather than throwing. */
export async function clientApi(body: Record<string, unknown>): Promise<Record<string, unknown>> {
  const res = await fetch('/api/admin', {
    method: 'POST',
    headers: { ...(await adminHeaders()), 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const text = await res.text();
  try {
    return JSON.parse(text) as Record<string, unknown>;
  } catch {
    return { error: `Server error ${res.status}: ${text.slice(0, 200)}` } as Record<string, unknown>;
  }
}

/**
 * A portal client's work: Profile (details, requests, vault, proposals,
 * activity, onboarding) and Projects (each with its proposals, invoices,
 * files, milestones, requests and activity). Shown as the Client tab of the
 * contact panel (ContactDrawer), which already shows who they are.
 */
/** The panel's tabs show one part each; with no view (a client with no CRM contact) it has its own tabs. */
export type ClientView = 'projects' | 'money' | 'portal';

export function ClientPortal({ clientId, onDeleted, view, onPortalTab }: {
  clientId: string; onDeleted: () => void; view?: ClientView;
  /** Portal setup's questionnaire step: the panel switches to the tab with the questionnaires. */
  onPortalTab?: () => void;
}) {
  const [clientData, setClientData] = useState<ClientData | null>(null);
  const [failed, setFailed] = useState('');
  const [activeTab, setActiveTab] = useState<Tab>('projects');
  const { notify } = useCrm();

  const api = clientApi;

  const router = useRouter();
  /** From the portal setup card: the questionnaires card, or the project's page for milestones. */
  function goTo(where: 'questionnaires' | 'milestones', projectId: string) {
    if (where === 'milestones') { router.push(`/admin/projects/${projectId}?tab=details`); return; }
    setActiveTab('profile');
    onPortalTab?.();
    setTimeout(() => document.getElementById('client-questionnaires')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 80);
  }

  useEffect(() => {
    let cancelled = false;
    api({ action: 'get_client_data', clientId }).then((r) => {
      if (cancelled) return;
      if (r.error) setFailed(String(r.error));
      else setClientData(r.data as ClientData);
    });
    return () => { cancelled = true; };
  }, [clientId, api]);

  const refreshClientData = useCallback(async () => {
    const r = await api({ action: 'get_client_data', clientId });
    if (!r.error) setClientData(r.data as ClientData);
  }, [clientId, api]);

  if (!clientData) return <p className={w.empty}>{failed || 'Loading…'}</p>;

  const TABS: { id: Tab; label: string; count?: number }[] = [
    { id: 'projects', label: 'Projects', count: clientData.projects.filter((pr) => !pr.archived).length },
    { id: 'money', label: 'Money' },
    { id: 'profile', label: 'Portal' },
  ];
  const unpaid = clientData.invoices.filter((i) => i.status !== 'paid' && !(i as { declined_at?: string | null }).declined_at);
  const shown: ClientView = view ?? (activeTab === 'profile' ? 'portal' : activeTab);
  const dangerZone = (
    <ClientDangerZone api={api} clientId={clientId} clientName={clientData.profile?.full_name ?? 'this client'}
      clientEmail={clientData.profile?.email ?? null} onRefresh={refreshClientData} onDeleted={onDeleted} />
  );

  if (view) return (
    <div style={{ display: 'grid', gap: 16 }}>
      {view === 'projects' && <>
        <PortalSetup clientId={clientId} version={clientData} onGo={goTo} notify={notify} />
        <div className={w.card} style={{ padding: 22 }}>
          <ProjectsTab clientId={clientId} data={clientData} api={api} onRefresh={refreshClientData} />
        </div>
      </>}
      {view === 'money' && <MoneyView clientId={clientId} data={clientData} api={api} onRefresh={refreshClientData} />}
      {view === 'portal' && <>
        <PortalActivity clientId={clientId} />
        <div className={w.card} style={{ padding: 22 }}>
          <ProfileTab clientId={clientId} data={clientData} api={api} onRefresh={refreshClientData} />
        </div>
        {dangerZone}
      </>}
    </div>
  );

  return (
    <div style={{ display: 'grid', gap: 16 }}>
      <div className={w.statRow} style={{ marginBottom: 0 }}>
        <div className={w.stat}><p className={w.statLabel}>Projects</p><p className={w.statValue}>{clientData.projects.filter((pr) => !pr.archived).length}</p></div>
        <div className={w.stat}><p className={w.statLabel}>Unpaid</p><p className={w.statValue}>{fmtAmount(unpaid.reduce((sum, i) => sum + i.amount_cents, 0))}</p><p className={w.statNote}>{unpaid.length} invoice{unpaid.length === 1 ? '' : 's'}</p></div>
        <div className={w.stat}><p className={w.statLabel}>Open requests</p><p className={w.statValue}>{clientData.requests.filter((r) => r.status !== 'completed').length}</p></div>
      </div>

      <PortalSetup clientId={clientId} version={clientData} onGo={goTo} notify={notify} />
      <PortalActivity clientId={clientId} />

      <div className={w.tabs} role="tablist" aria-label="Client">
        {TABS.map((t) => (
          <button key={t.id} type="button" role="tab" aria-selected={activeTab === t.id} className={`${w.tab} ${activeTab === t.id ? w.tabOn : ''}`} onClick={() => setActiveTab(t.id)}>
            {t.label}{t.count ? ` · ${t.count}` : ''}
          </button>
        ))}
      </div>

      <div className={w.card} style={{ padding: 22 }}>
        {shown === 'portal' && <ProfileTab clientId={clientId} data={clientData} api={api} onRefresh={refreshClientData} />}
        {shown === 'projects' && <ProjectsTab clientId={clientId} data={clientData} api={api} onRefresh={refreshClientData} />}
      </div>
      {shown === 'money' && <MoneyView clientId={clientId} data={clientData} api={api} onRefresh={refreshClientData} />}

      {dangerZone}
    </div>
  );
}

// ── New Client Form ────────────────────────────────────────────────────────────
export function NewClientForm({ api, onCreated }: { api: (b: Record<string, unknown>) => Promise<Record<string, unknown>>; onCreated: (id: string) => void }) {
  const [email, setEmail] = useState('');
  const [fullName, setFullName] = useState('');
  const [companyName, setCompanyName] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!email || !fullName) { setError('Email and full name are required'); return; }
    setSaving(true); setError('');
    const r = await api({ action: 'create_client', email, full_name: fullName, company_name: companyName }) as { ok?: boolean; data?: { id: string }; error?: string };
    if (r.error) { setError(r.error); setSaving(false); return; }
    onCreated(r.data!.id);
  }

  return (
    <form onSubmit={handleSubmit} style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
      <FormGrid>
        <FormRow label="Email *"><input style={INPUT} type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="client@example.com" /></FormRow>
        <FormRow label="Full Name *"><input style={INPUT} value={fullName} onChange={(e) => setFullName(e.target.value)} placeholder="Jane Smith" /></FormRow>
        <FormRow label="Company"><input style={INPUT} value={companyName} onChange={(e) => setCompanyName(e.target.value)} placeholder="Acme Inc." /></FormRow>
      </FormGrid>
      <div>
        <Btn type="submit" disabled={saving}>{saving ? 'Creating…' : 'Create Client'}</Btn>
        <ErrorMsg msg={error} />
      </div>
    </form>
  );
}

// ── Profile Tab ────────────────────────────────────────────────────────────────
function ProfileTab({ clientId, data, api, onRefresh }: { clientId: string; data: ClientData; api: (b: Record<string, unknown>) => Promise<Record<string, unknown>>; onRefresh: () => void }) {
  const p = data.profile;
  const [fullName, setFullName] = useState(p?.full_name ?? '');
  const [companyName, setCompanyName] = useState(p?.company_name ?? '');
  const [initials, setInitials] = useState(p?.initials ?? '');
  const [email, setEmail] = useState(p?.email ?? '');
  const [phone, setPhone] = useState(formatPhone(p?.phone));
  const [smsOptIn, setSmsOptIn] = useState(Boolean(p?.sms_opt_in));
  const [billingAddress, setBillingAddress] = useState(p?.billing_address ?? '');
  const [welcomeOn, setWelcomeOn] = useState(Boolean(p?.welcome_on));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const { remind, dialog } = usePortalReminder(api, onRefresh);

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true); setError(''); setSuccess('');
    const r = await api({ action: 'update_profile', clientId, full_name: fullName, company_name: companyName, initials, email, phone, sms_opt_in: smsOptIn, billing_address: billingAddress }) as { ok?: boolean; error?: string };
    if (r.error) setError(r.error); else { setSuccess('Saved.'); onRefresh(); }
    setSaving(false);
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 0 }}>
      <form onSubmit={handleSave} style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
        <FormGrid>
          <FormRow label="Full Name"><input style={INPUT} value={fullName} onChange={(e) => setFullName(e.target.value)} /></FormRow>
          <FormRow label="Email"><input style={INPUT} type="email" value={email} onChange={(e) => setEmail(e.target.value)} /></FormRow>
          <FormRow label="Company"><input style={INPUT} value={companyName} onChange={(e) => setCompanyName(e.target.value)} /></FormRow>
          <FormRow label="Initials"><input style={INPUT} value={initials} onChange={(e) => setInitials(e.target.value)} maxLength={3} /></FormRow>
          <FormRow label="Mobile"><input style={INPUT} type="tel" inputMode="tel" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="(555) 123-4567" /></FormRow>
        </FormGrid>
        <FormRow label="Billing address (on their invoices and receipts)">
          <textarea style={{ ...INPUT, minHeight: 64, resize: 'vertical', fontFamily: F.inter }} value={billingAddress} onChange={(e) => setBillingAddress(e.target.value)} placeholder={'123 Main St\nDallas, TX 75201'} />
        </FormRow>
        <label style={{ display: 'flex', gap: 8, alignItems: 'flex-start', fontFamily: F.inter, fontSize: 13, color: phone.trim() ? DARK : '#bfbfbf' }}>
          <input type="checkbox" checked={smsOptIn && Boolean(phone.trim())} disabled={!phone.trim()} onChange={(e) => setSmsOptIn(e.target.checked)} style={{ marginTop: 2, accentColor: PINK }} />
          <span>
            Client agreed to receive text messages
            {p?.sms_opt_in && p.sms_opt_in_at && <span style={{ color: '#808080' }}> · since {fmtDate(p.sms_opt_in_at)}</span>}
            <span style={{ display: 'block', fontSize: 11, color: '#bfbfbf' }}>Clients can also turn this on or off themselves in portal settings.</span>
          </span>
        </label>
        <WelcomeSwitch
          on={welcomeOn}
          doneAt={p?.welcome_done_at ?? null}
          onChange={async (on) => {
            setError(''); setSuccess('');
            setWelcomeOn(on);
            const r = await api({ action: 'set_welcome', clientId, on }) as { error?: string };
            if (r.error) { setError(r.error); setWelcomeOn(!on); }
            else setSuccess(on ? 'They’ll see the walkthrough next time they open the portal.' : 'Walkthrough off: they go straight to their dashboard.');
          }}
        />
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
          <Btn type="submit" disabled={saving}>{saving ? 'Saving…' : 'Save Changes'}</Btn>
          <Btn variant="ghost" onClick={() => remind({ kind: 'custom', clientId }, 'Message client')}>✉ Message Client</Btn>
          <Btn variant="ghost" onClick={() => window.location.assign(`/admin/welcome-preview?client=${clientId}&name=${encodeURIComponent(fullName)}&company=${encodeURIComponent(companyName)}&email=${encodeURIComponent(p?.email ?? '')}`)}>Preview welcome</Btn>
          <ErrorMsg msg={error} /><SuccessMsg msg={success} />
        </div>
      </form>
      {dialog}
      <Divider />
      <CredentialsSection clientId={clientId} data={data} api={api} onRefresh={onRefresh} />
      <Divider />
      <ActivitySection activity={data.activity} />
      <Divider />
      <div id="client-questionnaires" style={{ scrollMarginTop: 16 }}>
        <QuestionnairesSection clientId={clientId} projects={data.projects} reminders={data.reminders} remind={remind} />
      </div>
      <Divider />
      <AssetRequestsSection clientId={clientId} projects={data.projects} reminders={data.reminders} remind={remind} />
      <Divider />
      <ColorPalettesSection clientId={clientId} projects={data.projects} reminders={data.reminders} remind={remind} />
      <Divider />
      <OnboardingTab clientId={clientId} data={data} api={api} onRefresh={onRefresh} />
    </div>
  );
}

// ── Request Inbox ──────────────────────────────────────────────────────────────
// Clients brain-dump from /portal/requests with no project attached.
// This is where those get filed into an existing project or turned into a new one.
function RequestInboxSection({ clientId, data, api, onRefresh }: {
  clientId: string; data: ClientData;
  api: (b: Record<string, unknown>) => Promise<Record<string, unknown>>;
  onRefresh: () => void;
}) {
  const projects = data.projects.filter(p => !p.archived);
  // Unfiled means: no project, or a project name the client proposed that doesn't
  // exist yet. Both need a decision from you.
  const isProposal = (r: Request) => !!r.project_name && !data.projects.some(p => p.name === r.project_name);
  const inbox      = data.requests.filter(r => !r.project_name || isProposal(r));
  // Dumps sent from a project's page are filed already — still listed here so they're seen.
  const filed      = data.requests.filter(r => !inbox.includes(r))
    .sort((a, b) => (b.created_at ?? '').localeCompare(a.created_at ?? ''));

  const [busyId,     setBusyId]     = useState<string | null>(null);
  const [newForId,   setNewForId]   = useState<string | null>(null);
  const [newName,    setNewName]    = useState('');
  const [newColor,   setNewColor]   = useState(PINK);
  const [error,      setError]      = useState('');

  async function assignTo(req: Request, projectName: string) {
    setBusyId(req.id); setError('');
    const r = await api({ action: 'assign_request', id: req.id, project_name: projectName }) as { error?: string };
    setBusyId(null);
    if (r.error) { setError(r.error); return; }
    onRefresh();
  }

  function startNewProject(req: Request) {
    setNewForId(req.id);
    // If the client proposed a name, start from theirs rather than the dump's title.
    setNewName(req.project_name || req.title);
    setNewColor(PINK);
    setError('');
  }

  async function createProjectFrom(req: Request) {
    const name = newName.trim();
    if (!name) { setError('Give the new project a name'); return; }
    if (projects.some(p => p.name.toLowerCase() === name.toLowerCase())) {
      setError('A project with that name already exists — file it under that one instead.');
      return;
    }
    setBusyId(req.id); setError('');
    const created = await api({ action: 'add_project', clientId, name, status: 'kickoff', progress: 0, color: newColor }) as { error?: string };
    if (created.error) { setError(created.error); setBusyId(null); return; }
    const assigned = await api({ action: 'assign_request', id: req.id, project_name: name }) as { error?: string };
    setBusyId(null);
    if (assigned.error) { setError(assigned.error); return; }
    setNewForId(null); setNewName('');
    onRefresh();
  }

  async function handleDelete(req: Request) {
    if (!confirm(`Delete "${req.title}"? This removes it from the client's list too.`)) return;
    const r = await api({ action: 'delete_request', id: req.id }) as { error?: string };
    if (r.error) setError(r.error); else onRefresh();
  }

  return (
    <div>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, margin: '0 0 4px' }}>
        <h3 style={{ fontFamily: F.inter, fontSize: 13, fontWeight: 800, color: DARK, margin: 0 }}>Brain Dumps</h3>
        <span style={{ fontFamily: F.inter, fontSize: 11, fontWeight: 700, background: inbox.length ? '#ffffff' : '#f5f5f5', color: inbox.length ? ORANGE : '#808080', padding: '1px 7px', borderRadius: 999 }}>{inbox.length}</span>
      </div>
      <p style={{ fontFamily: F.inter, fontSize: 12, color: '#bfbfbf', margin: '0 0 12px' }}>
        Everything they've brain-dumped. Ones sent without a project are listed first: file each under a project or start a new one.
      </p>

      <ErrorMsg msg={error} />

      {inbox.length === 0 ? (
        filed.length === 0 && <p style={{ fontFamily: F.inter, fontSize: 14, color: '#bfbfbf', margin: 0 }}>No brain dumps yet.</p>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          {inbox.map((req) => {
            const busy = busyId === req.id;
            return (
              <div key={req.id} style={{ border: '1px solid var(--a-border)', borderLeft: `3px solid ${ORANGE}`, borderRadius: 8, padding: '12px 16px' }}>
                <div style={{ display: 'flex', alignItems: 'flex-start', gap: 10, flexWrap: 'wrap', marginBottom: 10 }}>
                  <div style={{ flex: 1, minWidth: 180 }}>
                    <div style={{ fontFamily: F.inter, fontSize: 14, fontWeight: 700, color: DARK }}>{req.title}</div>
                    {req.description && (
                      <p style={{ fontFamily: F.inter, fontSize: 13, color: '#808080', margin: '4px 0 0', whiteSpace: 'pre-wrap' }}>{req.description}</p>
                    )}
                    <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 6 }}>
                      {isProposal(req) && (
                        <span style={{ fontFamily: F.inter, fontSize: 11, fontWeight: 700, background: '#ffffff', color: PURPLE, padding: '2px 9px', borderRadius: 999 }}>
                          ✦ Wants a new project: {req.project_name}
                        </span>
                      )}
                      {req.type && <span style={{ fontFamily: F.inter, fontSize: 11, fontWeight: 700, background: '#f5f5f5', color: '#808080', padding: '2px 9px', borderRadius: 999 }}>{req.type}</span>}
                      {req.priority !== 'normal' && (
                        <span style={{ fontFamily: F.inter, fontSize: 11, fontWeight: 700, background: req.priority === 'high' ? '#ffffff' : '#f5f5f5', color: req.priority === 'high' ? PINK : '#808080', padding: '2px 9px', borderRadius: 999, textTransform: 'capitalize' }}>{req.priority}</span>
                      )}
                      {req.created_at && <span style={{ fontFamily: F.inter, fontSize: 11, color: '#bfbfbf', alignSelf: 'center' }}>{fmtDate(req.created_at)}</span>}
                    </div>
                  </div>
                  <Btn variant="danger" style={{ padding: '4px 10px', fontSize: 12 }} onClick={() => handleDelete(req)}>Delete</Btn>
                </div>

                {newForId === req.id ? (
                  <div style={{ background: 'var(--a-surface-2)', border: '1px solid var(--a-border)', borderRadius: 8, padding: 12, display: 'flex', gap: 10, alignItems: 'flex-end', flexWrap: 'wrap' }}>
                    <div style={{ flex: 1, minWidth: 200 }}>
                      <label style={LABEL}>New Project Name</label>
                      <input style={INPUT} value={newName} onChange={(e) => setNewName(e.target.value)} placeholder="Website Redesign" />
                    </div>
                    <div>
                      <label style={LABEL}>Colour</label>
                      <ColorPicker value={newColor} onChange={setNewColor} />
                    </div>
                    <div style={{ display: 'flex', gap: 8 }}>
                      <Btn onClick={() => createProjectFrom(req)} disabled={busy}>{busy ? 'Creating…' : 'Create & File'}</Btn>
                      <Btn variant="ghost" onClick={() => setNewForId(null)}>Cancel</Btn>
                    </div>
                  </div>
                ) : (
                  <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
                    <select
                      style={{ ...SELECT, width: 'auto', minWidth: 200, opacity: busy ? 0.6 : 1 }}
                      value=""
                      disabled={busy || projects.length === 0}
                      onChange={(e) => { if (e.target.value) assignTo(req, e.target.value); }}
                    >
                      <option value="">{projects.length === 0 ? 'No projects yet' : busy ? 'Filing…' : 'File under existing project…'}</option>
                      {projects.map(p => <option key={p.id} value={p.name}>{p.name}</option>)}
                    </select>
                    <Btn variant="ghost" onClick={() => startNewProject(req)} disabled={busy}>
                      {isProposal(req) ? `+ Create “${req.project_name}”` : '+ New Project From This'}
                    </Btn>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {filed.length > 0 && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginTop: inbox.length ? 12 : 0 }}>
          {filed.map((req) => (
            <div key={req.id} style={{ border: '1px solid var(--a-border)', borderLeft: `3px solid ${BLUE}`, borderRadius: 8, padding: '12px 16px' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                <span style={{ fontFamily: F.inter, fontSize: 14, fontWeight: 700, color: DARK, flex: 1, minWidth: 160 }}>{req.title}</span>
                <Badge status={req.status} />
              </div>
              {req.description && (
                <p style={{ fontFamily: F.inter, fontSize: 13, color: '#808080', margin: '4px 0 0', whiteSpace: 'pre-wrap' }}>{req.description}</p>
              )}
              <p style={{ fontFamily: F.inter, fontSize: 12, color: '#808080', margin: '6px 0 0' }}>
                {req.project_name}{req.created_at ? ` · ${new Date(req.created_at).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}` : ''}
              </p>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

// ── Activity Section ───────────────────────────────────────────────────────────
// Every activity row for the client, across all projects — the profile is meant to
// read as the whole history, so the list only collapses for length, never filters.
function ActivitySection({ activity }: { activity: Activity[] }) {
  const [showAll, setShowAll] = useState(false);
  const INITIAL = 10;
  const visible = showAll ? activity : activity.slice(0, INITIAL);

  return (
    <div>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, margin: '0 0 12px' }}>
        <h3 style={{ fontFamily: F.inter, fontSize: 13, fontWeight: 800, color: DARK, margin: 0 }}>Activity</h3>
        <span style={{ fontFamily: F.inter, fontSize: 11, fontWeight: 700, background: '#f5f5f5', color: '#808080', padding: '1px 7px', borderRadius: 999 }}>{activity.length}</span>
      </div>

      {activity.length === 0 ? (
        <p style={{ fontFamily: F.inter, fontSize: 14, color: '#bfbfbf', margin: 0 }}>No activity yet.</p>
      ) : (
        <>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            {visible.map((item) => (
              <div key={item.id} style={{ display: 'flex', alignItems: 'flex-start', gap: 12 }}>
                <div style={{ width: 8, height: 8, borderRadius: '50%', background: item.dot_color, flexShrink: 0, marginTop: 4 }} />
                <div style={{ flex: 1, minWidth: 0 }}>
                  {item.project_name && (
                    <div style={{ fontFamily: F.inter, fontSize: 11, fontWeight: 700, color: item.dot_color, marginBottom: 1 }}>{item.project_name}</div>
                  )}
                  <div style={{ fontFamily: F.inter, fontSize: 13, color: DARK }}>{item.text}</div>
                  <div style={{ fontFamily: F.inter, fontSize: 11, color: '#bfbfbf', marginTop: 1 }}>{relTime(item.created_at)}</div>
                </div>
              </div>
            ))}
          </div>
          {activity.length > INITIAL && (
            <button
              type="button"
              onClick={() => setShowAll(v => !v)}
              style={{ marginTop: 14, fontFamily: F.inter, fontSize: 12, fontWeight: 700, color: BLUE, background: 'transparent', border: 'none', cursor: 'pointer', padding: 0 }}
            >
              {showAll ? 'Show less' : `Show all ${activity.length} updates`}
            </button>
          )}
        </>
      )}
    </div>
  );
}

// ── Credentials Section ────────────────────────────────────────────────────────
const CRED_CATEGORIES: Record<string, { label: string; color: string; bg: string }> = {
  website_host: { label: 'Website Host',     color: '#fff', bg: BLUE },
  domain:       { label: 'Domain Registrar', color: '#fff', bg: PURPLE },
  cms:          { label: 'CMS / Admin',      color: '#fff', bg: PINK },
  ftp:          { label: 'FTP / Server',     color: DARK,   bg: ORANGE },
  analytics:    { label: 'Analytics',        color: DARK,   bg: GREEN },
  social:       { label: 'Social Account',   color: '#fff', bg: PINK },
  email:        { label: 'Email / Mailing',  color: '#fff', bg: BLUE },
  other:        { label: 'Other',            color: DARK,   bg: '#f5f5f5' },
};

function CredentialsSection({ clientId, data, api, onRefresh }: {
  clientId: string;
  data: ClientData;
  api: (b: Record<string, unknown>) => Promise<Record<string, unknown>>;
  onRefresh: () => void;
}) {
  const credentials = data.credentials ?? [];
  const [revealed,  setRevealed]  = useState<Record<string, { secret: string; notes: string }>>({});
  const [revealing, setRevealing] = useState<string | null>(null);
  const [copied,    setCopied]    = useState('');
  const [error,     setError]     = useState('');
  // null = closed, 'new' = adding, otherwise the entry being edited.
  const [editing,   setEditing]   = useState<Credential | 'new' | null>(null);

  async function toggleReveal(c: Credential) {
    if (revealed[c.id]) {
      setRevealed(prev => { const next = { ...prev }; delete next[c.id]; return next; });
      return;
    }
    setRevealing(c.id); setError('');
    const r = await api({ action: 'reveal_credential', id: c.id }) as { data?: { secret: string; notes: string }; error?: string };
    setRevealing(null);
    if (r.error || !r.data) { setError(r.error ?? 'Could not open this credential.'); return; }
    setRevealed(prev => ({ ...prev, [c.id]: r.data! }));
    onRefresh();
  }

  async function handleDelete(c: Credential) {
    if (!confirm(`Delete "${c.label}"? The client will no longer see it in their vault either.`)) return;
    const r = await api({ action: 'delete_credential', id: c.id }) as { error?: string };
    if (r.error) setError(r.error); else onRefresh();
  }

  async function copyValue(key: string, value: string) {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(key);
      setTimeout(() => setCopied(k => (k === key ? '' : k)), 1600);
    } catch { /* clipboard unavailable — the value is on screen anyway */ }
  }

  const projectName = (id: string | null) => data.projects.find(p => p.id === id)?.name ?? '';

  const rowLabel: React.CSSProperties = { fontFamily: F.inter, fontSize: 11, fontWeight: 700, color: '#808080', width: 72, flexShrink: 0 };
  const linkBtn: React.CSSProperties = { fontFamily: F.inter, fontSize: 11, fontWeight: 700, color: BLUE, background: 'transparent', border: 'none', cursor: 'pointer', padding: 0 };

  return (
    <div>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, margin: '0 0 4px' }}>
        <h3 style={{ fontFamily: F.inter, fontSize: 13, fontWeight: 800, color: DARK, margin: 0 }}>Secure Vault</h3>
        <span style={{ fontFamily: F.inter, fontSize: 11, fontWeight: 700, background: '#f5f5f5', color: '#808080', padding: '1px 7px', borderRadius: 999 }}>{credentials.length}</span>
        {editing === null && (
          <Btn variant="ghost" style={{ marginLeft: 'auto', padding: '4px 12px', fontSize: 12 }} onClick={() => setEditing('new')}>+ Add login</Btn>
        )}
      </div>
      <p style={{ fontFamily: F.inter, fontSize: 12, color: '#bfbfbf', margin: '0 0 12px' }}>
        Logins from the client&rsquo;s portal, or ones they gave you another way. Stored encrypted and shown in the client&rsquo;s vault — revealing one is recorded and shown to the client.
      </p>

      <ErrorMsg msg={error} />

      {editing !== null && (
        <CredentialForm
          key={editing === 'new' ? 'new' : editing.id}
          clientId={clientId}
          credential={editing === 'new' ? null : editing}
          projects={data.projects}
          api={api}
          onCancel={() => setEditing(null)}
          onSaved={() => {
            if (editing !== 'new') setRevealed(prev => { const next = { ...prev }; delete next[editing.id]; return next; });
            setEditing(null);
            onRefresh();
          }}
        />
      )}

      {credentials.length === 0 ? (
        editing === null && <p style={{ fontFamily: F.inter, fontSize: 14, color: '#bfbfbf', margin: 0 }}>No credentials saved yet.</p>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          {credentials.map((c) => {
            const cat  = CRED_CATEGORIES[c.category] ?? CRED_CATEGORIES.other;
            const open = revealed[c.id];
            const proj = projectName(c.project_id);
            return (
              <div key={c.id} style={{ border: '1px solid var(--a-border)', borderRadius: 8, padding: '12px 16px' }}>
                <div style={{ display: 'flex', alignItems: 'flex-start', gap: 10, flexWrap: 'wrap', marginBottom: 10 }}>
                  <div style={{ flex: 1, minWidth: 160 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginBottom: 3 }}>
                      <span style={{ fontFamily: F.inter, fontSize: 14, fontWeight: 700, color: DARK }}>{c.label}</span>
                      <span style={{ fontFamily: F.inter, fontSize: 11, fontWeight: 700, background: cat.bg, color: cat.color, padding: '2px 9px', borderRadius: 999 }}>{cat.label}</span>
                      {proj && <span style={{ fontFamily: F.inter, fontSize: 11, fontWeight: 700, background: '#f5f5f5', color: '#808080', padding: '2px 9px', borderRadius: 999 }}>{proj}</span>}
                    </div>
                    {c.site_url && (
                      <a href={c.site_url} target="_blank" rel="noopener noreferrer" style={{ fontFamily: F.inter, fontSize: 12, color: BLUE, textDecoration: 'none', wordBreak: 'break-all' }}>
                        {c.site_url} ↗
                      </a>
                    )}
                  </div>
                  <div style={{ display: 'flex', gap: 8, flexShrink: 0 }}>
                    <Btn variant="ghost" style={{ padding: '4px 12px', fontSize: 12 }} onClick={() => toggleReveal(c)} disabled={revealing === c.id}>
                      {revealing === c.id ? 'Opening…' : open ? 'Hide' : 'Reveal'}
                    </Btn>
                    <Btn variant="ghost" style={{ padding: '4px 12px', fontSize: 12 }} onClick={() => setEditing(c)}>Edit</Btn>
                    <Btn variant="danger" style={{ padding: '4px 10px', fontSize: 12 }} onClick={() => handleDelete(c)}>Delete</Btn>
                  </div>
                </div>

                <div style={{ background: 'var(--a-surface-2)', border: '1px solid #f5f5f5', borderRadius: 8, padding: '10px 14px', display: 'flex', flexDirection: 'column', gap: 8 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                    <span style={rowLabel}>User</span>
                    <span style={{ fontFamily: F.inter, fontSize: 13, color: c.username ? DARK : '#bfbfbf', flex: 1, minWidth: 120, wordBreak: 'break-all' }}>{c.username || 'Not provided'}</span>
                    {c.username && (
                      <button type="button" style={linkBtn} onClick={() => copyValue(`u-${c.id}`, c.username)}>
                        {copied === `u-${c.id}` ? 'Copied' : 'Copy'}
                      </button>
                    )}
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                    <span style={rowLabel}>Password</span>
                    <span style={{ fontFamily: open ? 'ui-monospace, SFMono-Regular, Menlo, monospace' : F.inter, fontSize: 13, color: c.has_secret ? DARK : '#bfbfbf', flex: 1, minWidth: 120, wordBreak: 'break-all' }}>
                      {!c.has_secret ? 'Not provided' : open ? (open.secret || '—') : '••••••••••'}
                    </span>
                    {c.has_secret && open && (
                      <button type="button" style={linkBtn} onClick={() => copyValue(`p-${c.id}`, open.secret)}>
                        {copied === `p-${c.id}` ? 'Copied' : 'Copy'}
                      </button>
                    )}
                  </div>
                  {c.has_notes && (
                    <div style={{ display: 'flex', alignItems: 'flex-start', gap: 10 }}>
                      <span style={{ ...rowLabel, paddingTop: 2 }}>Notes</span>
                      <span style={{ fontFamily: F.inter, fontSize: 13, color: DARK, flex: 1, whiteSpace: 'pre-wrap' }}>
                        {open ? (open.notes || '—') : '•••••• (shown when revealed)'}
                      </span>
                    </div>
                  )}
                </div>

                <div style={{ display: 'flex', gap: 14, flexWrap: 'wrap', marginTop: 8 }}>
                  <span style={{ fontFamily: F.inter, fontSize: 11, color: '#bfbfbf' }}>Added {fmtDate(c.created_at)}</span>
                  <span style={{ fontFamily: F.inter, fontSize: 11, color: '#bfbfbf' }}>Updated {fmtDate(c.updated_at)}</span>
                  {c.last_viewed_at && (
                    <span style={{ fontFamily: F.inter, fontSize: 11, color: '#bfbfbf' }}>Last revealed {fmtDate(c.last_viewed_at)}</span>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

/** Add or edit a vault entry for a login the client handed over outside the portal. */
function CredentialForm({ clientId, credential, projects, api, onCancel, onSaved }: {
  clientId: string;
  credential: Credential | null;
  projects: Project[];
  api: (b: Record<string, unknown>) => Promise<Record<string, unknown>>;
  onCancel: () => void;
  onSaved: () => void;
}) {
  const [label,     setLabel]     = useState(credential?.label ?? '');
  const [category,  setCategory]  = useState(credential?.category ?? 'website_host');
  const [siteUrl,   setSiteUrl]   = useState(credential?.site_url ?? '');
  const [username,  setUsername]  = useState(credential?.username ?? '');
  const [secret,    setSecret]    = useState('');
  const [notes,     setNotes]     = useState('');
  const [projectId, setProjectId] = useState(credential?.project_id ?? '');
  const [showPw,    setShowPw]    = useState(false);
  const [saving,    setSaving]    = useState(false);
  const [error,     setError]     = useState('');

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (!label.trim()) { setError('Give it a label, e.g. "GoDaddy hosting".'); return; }
    setSaving(true); setError('');
    const r = await api({
      action: 'save_credential',
      id: credential?.id,
      clientId,
      label, category, site_url: siteUrl, username, secret, notes,
      projectId: projectId || null,
    }) as { error?: string };
    setSaving(false);
    if (r.error) { setError(r.error); return; }
    onSaved();
  }

  return (
    <form onSubmit={save} style={{ border: '1px solid var(--a-border)', borderRadius: 10, padding: 16, marginBottom: 12, display: 'flex', flexDirection: 'column', gap: 12 }}>
      <FormGrid>
        <FormRow label="Label *"><input style={INPUT} value={label} onChange={(e) => setLabel(e.target.value)} placeholder="GoDaddy hosting" /></FormRow>
        <FormRow label="Type">
          <select style={SELECT} value={category} onChange={(e) => setCategory(e.target.value)}>
            {Object.entries(CRED_CATEGORIES).map(([value, c]) => <option key={value} value={value}>{c.label}</option>)}
          </select>
        </FormRow>
        <FormRow label="Login page"><input style={INPUT} value={siteUrl} onChange={(e) => setSiteUrl(e.target.value)} placeholder="https://…" /></FormRow>
        <FormRow label="Username / email"><input style={INPUT} value={username} onChange={(e) => setUsername(e.target.value)} autoComplete="off" /></FormRow>
        <FormRow label={credential?.has_secret ? 'New password (blank keeps current)' : 'Password'}>
          <div style={{ display: 'flex', gap: 6 }}>
            <input style={INPUT} type={showPw ? 'text' : 'password'} value={secret} onChange={(e) => setSecret(e.target.value)} autoComplete="new-password" />
            <Btn variant="ghost" style={{ padding: '4px 10px', fontSize: 12 }} onClick={() => setShowPw(v => !v)}>{showPw ? 'Hide' : 'Show'}</Btn>
          </div>
        </FormRow>
        {projects.length > 0 && (
          <FormRow label="Project">
            <select style={SELECT} value={projectId} onChange={(e) => setProjectId(e.target.value)}>
              <option value="">None</option>
              {projects.map((pr) => <option key={pr.id} value={pr.id}>{pr.name}</option>)}
            </select>
          </FormRow>
        )}
      </FormGrid>
      <FormRow label={credential?.has_notes ? 'New notes (blank keeps current)' : 'Notes (2FA, security questions…)'}>
        <textarea style={{ ...INPUT, minHeight: 64, resize: 'vertical' }} value={notes} onChange={(e) => setNotes(e.target.value)} />
      </FormRow>
      <ErrorMsg msg={error} />
      <div style={{ display: 'flex', gap: 8 }}>
        <Btn type="submit" disabled={saving}>{saving ? 'Saving…' : credential ? 'Save changes' : 'Save to vault'}</Btn>
        <Btn variant="ghost" onClick={onCancel} disabled={saving}>Cancel</Btn>
      </div>
    </form>
  );
}

// ── Proposals Section ──────────────────────────────────────────────────────────
function ProposalsSection({ clientId, proposals, projects = [], reminders, api, onRefresh }: {
  clientId: string; proposals: Proposal[]; projects?: Project[]; reminders?: ReminderLog[];
  api: (b: Record<string, unknown>) => Promise<Record<string, unknown>>;
  onRefresh: () => void;
}) {
  const { remind, dialog } = usePortalReminder(api, onRefresh);
  const [uploading,        setUploading]        = useState(false);
  const [uploadingSignedId, setUploadingSignedId] = useState<string | null>(null);
  const [error,            setError]            = useState('');

  async function handleFile(file: File) {
    if (file.size > 50 * 1024 * 1024) { setError('File must be under 50 MB'); return; }
    setUploading(true); setError('');
    try {
      const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, '_');
      const path = await directUpload(api, file, `proposals/${clientId}/${Date.now()}-${safeName}`);
      const r = await api({ action: 'upload_proposal', clientId, name: file.name, path }) as { error?: string };
      if (r.error) setError(r.error); else onRefresh();
    } catch (e) { setError(e instanceof Error ? e.message : 'Upload failed — please try again.'); }
    finally { setUploading(false); }
  }

  async function handleUploadSigned(proposal: Proposal, file: File) {
    if (file.size > 50 * 1024 * 1024) { setError('File must be under 50 MB'); return; }
    setUploadingSignedId(proposal.id); setError('');
    try {
      const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, '_');
      const path = await directUpload(api, file, `proposals/${clientId}/signed/${Date.now()}-${safeName}`, true);
      const r = await api({ action: 'upload_signed_proposal', id: proposal.id, path }) as { error?: string };
      if (r.error) setError(r.error); else onRefresh();
    } catch (e) { setError(e instanceof Error ? e.message : 'Upload failed — please try again.'); }
    finally { setUploadingSignedId(null); }
  }

  function pickSignedFile(proposal: Proposal) {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.pdf,.doc,.docx';
    input.onchange = (e) => {
      const file = (e.target as HTMLInputElement).files?.[0];
      if (file) handleUploadSigned(proposal, file);
    };
    input.click();
  }

  async function handleDelete(id: string) {
    if (!confirm('Delete this proposal?')) return;
    const r = await api({ action: 'delete_proposal', id }) as { error?: string };
    if (r.error) setError(r.error); else onRefresh();
  }

  async function toggleStatus(p: Proposal) {
    const next = p.status === 'pending' ? 'signed' : 'pending';
    const r = await api({ action: 'set_proposal_status', id: p.id, status: next }) as { error?: string };
    if (r.error) setError(r.error); else onRefresh();
  }

  const STATUS_STYLE: Record<string, { bg: string; color: string }> = {
    pending: { bg: ORANGE, color: DARK },
    signed:  { bg: GREEN, color: DARK },
  };

  const projectName = (id?: string | null) => projects.find(p => p.id === id)?.name ?? '';
  const signedCount = proposals.filter(p => p.status === 'signed').length;

  return (
    <div>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, margin: '0 0 4px' }}>
        <h3 style={{ fontFamily: F.inter, fontSize: 13, fontWeight: 800, color: DARK, margin: 0 }}>Proposals</h3>
        <span style={{ fontFamily: F.inter, fontSize: 11, fontWeight: 700, background: '#f5f5f5', color: '#808080', padding: '1px 7px', borderRadius: 999 }}>{proposals.length}</span>
      </div>
      <p style={{ fontFamily: F.inter, fontSize: 12, color: '#bfbfbf', margin: '0 0 12px' }}>
        {proposals.length === 0
          ? 'Every proposal for this client, across all projects.'
          : `${signedCount} signed of ${proposals.length} — across all projects. Anything uploaded here is not tied to a project.`}
      </p>

      <DropZone onFile={handleFile} accept=".pdf,.doc,.docx" uploading={uploading} />
      <ErrorMsg msg={error} />
      {dialog}

      {proposals.length === 0 ? (
        <p style={{ fontFamily: F.inter, fontSize: 14, color: '#bfbfbf', margin: '12px 0 0' }}>No proposals uploaded yet.</p>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginTop: 8 }}>
          {proposals.map((p) => {
            const s = STATUS_STYLE[p.status] ?? STATUS_STYLE.pending;
            const signingThis = uploadingSignedId === p.id;
            return (
              <div key={p.id} style={{ border: '1px solid var(--a-border)', borderRadius: 8, padding: '12px 16px', display: 'flex', alignItems: 'flex-start', gap: 12, flexWrap: 'wrap' }}>
                <div style={{ width: 36, height: 36, borderRadius: 8, background: '#f5f5f5', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0, marginTop: 2 }}>
                  <svg width="16" height="16" viewBox="0 0 16 16" fill="none"><path d="M3 2h7l3 3v9H3V2z" stroke="#808080" strokeWidth="1.2"/><path d="M10 2v3h3" stroke="#808080" strokeWidth="1.2"/></svg>
                </div>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                    <span style={{ fontFamily: F.inter, fontSize: 14, fontWeight: 700, color: DARK }}>{p.name}</span>
                    <span style={{ fontFamily: F.inter, fontSize: 11, fontWeight: 700, background: p.project_id ? '#ffffff' : '#f5f5f5', color: p.project_id ? BLUE : '#808080', padding: '2px 9px', borderRadius: 999 }}>
                      {projectName(p.project_id) || (p.project_id ? 'Project' : 'General')}
                    </span>
                  </div>
                  <div style={{ fontFamily: F.inter, fontSize: 11, color: '#bfbfbf', marginTop: 2 }}>{fmtDate(p.created_at)}</div>

                  {/* Signed copy row */}
                  {p.signed_file_url ? (
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 8, flexWrap: 'wrap' }}>
                      <a href={p.signed_file_url} target="_blank" rel="noopener noreferrer" download
                        style={{ fontFamily: F.inter, fontSize: 12, fontWeight: 700, color: '#141414', textDecoration: 'none', background: '#ffffff', padding: '4px 10px', borderRadius: 8 }}>
                        ↓ Signed Copy
                      </a>
                      <Btn variant="ghost" style={{ padding: '4px 10px', fontSize: 11 }} onClick={() => pickSignedFile(p)} disabled={signingThis}>
                        {signingThis ? 'Uploading…' : 'Replace Signed'}
                      </Btn>
                    </div>
                  ) : (
                    <div style={{ marginTop: 8 }}>
                      <Btn variant="ghost" style={{ padding: '4px 12px', fontSize: 12, borderColor: '#141414', color: '#141414' }} onClick={() => pickSignedFile(p)} disabled={signingThis}>
                        {signingThis ? 'Uploading…' : '↑ Upload Signed Copy'}
                      </Btn>
                    </div>
                  )}
                </div>

                <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', flexShrink: 0 }}>
                  <span style={{ fontFamily: F.inter, fontSize: 11, fontWeight: 700, background: s.bg, color: s.color, padding: '3px 9px', borderRadius: 999, textTransform: 'capitalize' }}>{p.status}</span>
                  {p.status !== 'signed' && lastRemindedLabel(reminders, 'portal_proposal', p.id) && (
                    <span style={{ fontFamily: F.inter, fontSize: 11, color: '#808080' }}>{lastRemindedLabel(reminders, 'portal_proposal', p.id)}</span>
                  )}
                  <a href={p.file_url} target="_blank" rel="noopener noreferrer" style={{ fontFamily: F.inter, fontSize: 12, fontWeight: 700, color: BLUE, textDecoration: 'none' }}>Original ↗</a>
                  {p.status !== 'signed' && (
                    <Btn variant="ghost" style={{ padding: '4px 10px', fontSize: 12 }} onClick={() => remind({ kind: 'portal_proposal', id: p.id }, 'Remind about proposal')}>Remind</Btn>
                  )}
                  <Btn variant="ghost" style={{ padding: '4px 10px', fontSize: 12 }} onClick={() => toggleStatus(p)}>
                    {p.status === 'pending' ? 'Mark Signed' : 'Mark Pending'}
                  </Btn>
                  <Btn variant="danger" style={{ padding: '4px 10px', fontSize: 12 }} onClick={() => handleDelete(p.id)}>Delete</Btn>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

// ── Projects Tab ───────────────────────────────────────────────────────────────
function ProjectsTab({ clientId, data, api, onRefresh }: {
  clientId: string; data: ClientData; api: (b: Record<string, unknown>) => Promise<Record<string, unknown>>; onRefresh: () => void;
}) {
  const [name, setName] = useState('');
  const [status, setStatus] = useState('kickoff');
  const [progress, setProgress] = useState(0);
  const [color, setColor] = useState(PINK);
  const [addErr, setAddErr] = useState('');
  const [adding, setAdding] = useState(false);
  const [showForm, setShowForm] = useState(false);
  const [showArchived, setShowArchived] = useState(false);

  const active   = data.projects.filter(p => !p.archived);
  const archived = data.projects.filter(p => p.archived);

  async function handleAdd(e: React.FormEvent) {
    e.preventDefault();
    if (!name) { setAddErr('Name required'); return; }
    setAdding(true); setAddErr('');
    const r = await api({ action: 'add_project', clientId, name, status, progress, color }) as { error?: string };
    if (r.error) { setAddErr(r.error); setAdding(false); return; }
    setName(''); setStatus('kickoff'); setProgress(0); setColor(PINK); setShowForm(false);
    setAdding(false); onRefresh();
  }

  function renderCard(p: Project) {
    return <ProjectRow key={p.id} project={p} data={data} />;
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 0 }}>
      <SectionHead title="Projects" action={<Btn onClick={() => setShowForm(!showForm)}>{showForm ? 'Cancel' : '+ Add Project'}</Btn>} />

      {showForm && (
        <div style={{ background: 'var(--a-surface-2)', borderRadius: 10, border: '1px solid var(--a-border)', padding: 20, marginBottom: 20 }}>
          <form onSubmit={handleAdd} style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
            <FormGrid>
              <FormRow label="Name *"><input style={INPUT} value={name} onChange={(e) => setName(e.target.value)} placeholder="Brand Identity" /></FormRow>
              <FormRow label="Status">
                <select style={SELECT} value={status} onChange={(e) => setStatus(e.target.value)}>
                  <option value="kickoff">Kickoff</option><option value="in_progress">In Progress</option><option value="review">Review</option><option value="completed">Completed</option>
                </select>
              </FormRow>
              <FormRow label="Progress (0–100)"><input style={INPUT} type="number" min={0} max={100} value={progress} onChange={(e) => setProgress(Number(e.target.value))} /></FormRow>
            </FormGrid>
            <FormRow label="Color"><ColorPicker value={color} onChange={setColor} /></FormRow>
            <div><Btn type="submit" disabled={adding}>{adding ? 'Adding…' : 'Add Project'}</Btn><ErrorMsg msg={addErr} /></div>
          </form>
        </div>
      )}

      {/* Active projects */}
      {active.length === 0 ? (
        <p style={{ fontFamily: F.inter, fontSize: 14, color: '#bfbfbf', margin: '8px 0' }}>No active projects yet.</p>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          {active.map(renderCard)}
        </div>
      )}

      {/* Archived projects */}
      {archived.length > 0 && (
        <div style={{ marginTop: 24 }}>
          <button
            type="button"
            onClick={() => setShowArchived(v => !v)}
            style={{ display: 'flex', alignItems: 'center', gap: 8, background: 'none', border: 'none', cursor: 'pointer', padding: '6px 0', marginBottom: showArchived ? 10 : 0 }}
          >
            <svg width="12" height="12" viewBox="0 0 12 12" fill="none" style={{ transition: 'transform .2s', transform: showArchived ? 'rotate(90deg)' : 'rotate(0)' }}>
              <path d="M4 2.5l4 3.5-4 3.5" stroke="#808080" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
            <span style={{ fontFamily: F.inter, fontSize: 12, fontWeight: 700, color: '#808080' }}>
              Archived ({archived.length})
            </span>
          </button>
          {showArchived && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              {archived.map(renderCard)}
            </div>
          )}
        </div>
      )}

      <Divider />
      <RequestInboxSection clientId={clientId} data={data} api={api} onRefresh={onRefresh} />
    </div>
  );
}

/** One invoice's actions (mark paid, deposits, remind, recurring, PDF, edit, reopen, delete): its own page. */
export function InvoiceActions({ clientId, data, invoiceId, onRefresh }: { clientId: string; data: ClientData; invoiceId: string; onRefresh: () => void }) {
  const inv = data.invoices.find((i) => i.id === invoiceId);
  if (!inv) return null;
  const project = data.projects.find((pr) => (pr.crm_deal_id && pr.crm_deal_id === (inv as { crm_deal_id?: string | null }).crm_deal_id) || pr.name === inv.project_name)
    ?? { id: '', name: '', status: '', progress: 0, color: '' };
  return <ProjectSubInvoices project={project} invoices={[inv]} clientId={clientId} data={data} api={clientApi} onRefresh={onRefresh} bare />;
}

// ── Money: everything billed, by project ───────────────────────────────────────
function MoneyView({ clientId, data, api, onRefresh }: {
  clientId: string; data: ClientData; api: (b: Record<string, unknown>) => Promise<Record<string, unknown>>; onRefresh: () => void;
}) {
  const key = (v: string | null | undefined) => (v ?? '').trim().toLowerCase();
  const dealOf = (i: Invoice) => (i as { crm_deal_id?: string | null }).crm_deal_id ?? null;
  const belongs = (project: Project, deal: string | null | undefined, name: string | null | undefined) =>
    (!!project.crm_deal_id && deal === project.crm_deal_id) || (!!key(name) && key(name) === key(project.name));
  const estimates = data.estimates ?? [];
  const groups = [...data.projects].sort((a, b) => Number(!!a.archived) - Number(!!b.archived)).map((project) => ({
    project,
    invoices: data.invoices.filter((i) => belongs(project, dealOf(i), i.project_name)),
    estimates: estimates.filter((e) => belongs(project, e.crm_deal_id, e.title)),
  })).filter((g) => g.invoices.length || g.estimates.length);
  const loose = {
    invoices: data.invoices.filter((i) => !data.projects.some((pr) => belongs(pr, dealOf(i), i.project_name))),
    estimates: estimates.filter((e) => !data.projects.some((pr) => belongs(pr, e.crm_deal_id, e.title))),
  };
  const open = data.invoices.filter((i) => i.status !== 'paid' && !(i as { declined_at?: string | null }).declined_at);
  const paid = data.invoices.filter((i) => !(i as { declined_at?: string | null }).declined_at)
    .reduce((sum, i) => sum + i.amount_cents - (i.status === 'paid' ? 0 : remainingCents(i as Parameters<typeof remainingCents>[0])), 0);
  const none: Project = { id: '', name: '', status: '', progress: 0, color: '' };

  return (
    <div style={{ display: 'grid', gap: 16 }}>
      <div className={w.statRow} style={{ marginBottom: 0 }}>
        <div className={w.stat}><p className={w.statLabel}>Still owed</p><p className={w.statValue}>{fmtAmount(open.reduce((sum, i) => sum + remainingCents(i as Parameters<typeof remainingCents>[0]), 0))}</p><p className={w.statNote}>{open.length} unpaid invoice{open.length === 1 ? '' : 's'}</p></div>
        <div className={w.stat}><p className={w.statLabel}>Paid</p><p className={w.statValue}>{fmtAmount(paid)}</p></div>
        <div className={w.stat}><p className={w.statLabel}>Estimates</p><p className={w.statValue}>{estimates.length}</p></div>
      </div>
      <div style={{ borderRadius: 18, border: '1px solid var(--a-border)', overflow: 'hidden', background: '#fff' }}>
        {groups.length === 0 && loose.invoices.length === 0 && loose.estimates.length === 0 && (
          <ProjectSubInvoices project={none} invoices={[]} estimates={[]} clientId={clientId} data={data} api={api} onRefresh={onRefresh} title="Nothing billed yet" />
        )}
        {groups.map((g) => (
          <ProjectSubInvoices key={g.project.id} project={g.project} invoices={g.invoices} estimates={g.estimates} clientId={clientId} data={data} api={api} onRefresh={onRefresh}
            title={`${g.project.name}${g.project.archived ? ' (archived)' : ''}`}
            action={<Link href={`/admin/projects/${g.project.id}?tab=money`} className={p.btn} style={{ padding: '3px 8px', fontSize: 11 }}>Open project</Link>} />
        ))}
        {(loose.invoices.length > 0 || loose.estimates.length > 0) && (
          <ProjectSubInvoices project={none} invoices={loose.invoices} estimates={loose.estimates} clientId={clientId} data={data} api={api} onRefresh={onRefresh} title="Not on a project" />
        )}
      </div>
      <SubscriptionsList data={data} api={api} onRefresh={onRefresh} />
      <div className={w.card} style={{ padding: 22 }}>
        {/* Uploaded PDF proposals; builder proposals are on the Overview tab's deals. */}
        <ProposalsSection clientId={clientId} proposals={data.proposals} projects={data.projects} reminders={data.reminders} api={api} onRefresh={onRefresh} />
      </div>
    </div>
  );
}

// ── Projects on the Client tab ─────────────────────────────────────────────────
/** A project on the Client tab: a row that opens its Project page. */
function ProjectRow({ project, data }: { project: Project; data: ClientData }) {
  const sameProject = (deal: string | null | undefined, name: string | null | undefined) =>
    (!!project.crm_deal_id && deal === project.crm_deal_id) || (name ?? '').trim().toLowerCase() === project.name.trim().toLowerCase();
  const unpaid = data.invoices.filter(i => sameProject((i as { crm_deal_id?: string | null }).crm_deal_id, i.project_name) && i.status !== 'paid' && !(i as { declined_at?: string | null }).declined_at);
  const openRequests = data.requests.filter(r => r.project_name === project.name && r.status !== 'completed').length;
  return (
    <Link href={`/admin/projects/${project.id}`} style={{ borderRadius: 10, border: '1px solid var(--a-border)', padding: '14px 16px', display: 'flex', alignItems: 'center', gap: 14, background: '#fff', color: 'inherit', textDecoration: 'none' }}>
      <div style={{ width: 10, height: 10, borderRadius: '50%', background: project.color, flexShrink: 0 }} />
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ fontFamily: F.inter, fontSize: 14, fontWeight: 700, color: DARK }}>{project.name}</div>
        {project.kind !== 'care' && <div style={{ marginTop: 5, background: '#f0f0f0', borderRadius: 999, height: 4, width: '100%', maxWidth: 180 }}>
          <div style={{ height: 4, borderRadius: 999, background: project.color, width: `${project.progress}%` }} />
        </div>}
      </div>
      {unpaid.length > 0 && <span style={{ fontFamily: F.inter, fontSize: 11, fontWeight: 700, color: '#fff', background: '#fd6100', padding: '2px 8px', borderRadius: 999 }}>{unpaid.length} unpaid</span>}
      {openRequests > 0 && <span style={{ fontFamily: F.inter, fontSize: 11, fontWeight: 700, color: '#fff', background: BLUE, padding: '2px 8px', borderRadius: 999 }}>{openRequests} request{openRequests === 1 ? '' : 's'}</span>}
      {project.archived && <span style={{ fontFamily: F.inter, fontSize: 10, fontWeight: 700, color: '#808080', background: '#f0f0f0', padding: '2px 8px', borderRadius: 999, flexShrink: 0 }}>Archived</span>}
      <Badge status={project.status} />
      <span style={{ fontFamily: F.inter, fontSize: 12, color: '#808080', minWidth: 32 }}>{project.kind === 'care' ? 'Monthly' : `${project.progress}%`}</span>
      <span style={{ fontFamily: F.inter, fontSize: 12, fontWeight: 700, color: DARK }}>Open →</span>
    </Link>
  );
}

/** The client's data, for a project's page (the same read as the Client tab). */
export type { ClientData, Project as ClientProject };

/**
 * A project's parts that live with the client's data, for its Project page:
 * money (estimates, invoices, proposals), what the client sent (questionnaires,
 * file requests, brain dumps and requests, files) and the project's details
 * (name, stages, archive, delete) with its milestones and activity.
 */
export function ProjectPanels({ section, project, clientId, data, onRefresh, onDeleted }: {
  section: 'money' | 'client' | 'details'; project: Project; clientId: string; data: ClientData;
  onRefresh: () => void; onDeleted: () => void;
}) {
  const api = clientApi;
  const { remind, dialog: reminderDialog } = usePortalReminder(api, onRefresh);
  const projectProposals  = data.proposals.filter(p => p.project_id === project.id);
  const projectFiles      = data.files.filter(f => f.project_name === project.name);
  const projectMilestones = data.milestones.filter(m => m.project_name === project.name);
  const projectActivity   = data.activity.filter(a => a.project_name === project.name);
  const sameProject = (deal: string | null | undefined, name: string | null | undefined) =>
    (!!project.crm_deal_id && deal === project.crm_deal_id) || (name ?? '').trim().toLowerCase() === project.name.trim().toLowerCase();
  const projectInvoices   = data.invoices.filter(i => sameProject((i as { crm_deal_id?: string | null }).crm_deal_id, i.project_name));
  const projectEstimates  = (data.estimates ?? []).filter(e => sameProject(e.crm_deal_id, e.title));
  const projectRequests   = data.requests.filter(r => r.project_name === project.name);

  const box: React.CSSProperties = { borderRadius: 18, border: '1px solid var(--a-border)', overflow: 'hidden', background: '#fff' };
  if (section === 'money') return (
    <div style={box}>
      <ProjectSubInvoices  project={project} invoices={projectInvoices} estimates={projectEstimates} clientId={clientId} data={data} api={api} onRefresh={onRefresh} />
      <ProjectSubProposals project={project} proposals={projectProposals} clientId={clientId} reminders={data.reminders} api={api} onRefresh={onRefresh} />
    </div>
  );
  if (section === 'client') return (
    <div style={box}>
      <div style={{ padding: 16, borderBottom: '1px solid var(--a-border)' }}>
        <ProjectIntake clientId={clientId} projectId={project.id} projectName={project.name} remind={remind} />
      </div>
      {reminderDialog}
      <ProjectSubRequests project={project} requests={projectRequests} projects={data.projects} clientId={clientId} api={api} onRefresh={onRefresh} />
      <ProjectSubFiles project={project} files={projectFiles} invoices={projectInvoices} clientId={clientId} api={api} onRefresh={onRefresh} />
    </div>
  );
  return (
    <div style={box}>
      <ProjectDetails project={project} api={api} onRefresh={onRefresh} onDeleted={onDeleted} />
      <ProjectSubMilestones project={project} milestones={projectMilestones} clientId={clientId} api={api} onRefresh={onRefresh} />
      <ProjectSubActivity project={project} activity={projectActivity} clientId={clientId} api={api} onRefresh={onRefresh} />
    </div>
  );
}

/** Archive (everywhere: deal, recurring invoices, to-do lists, OneDrive → <project>/Archive) or Restore it all. */
async function archiveOrRestore(
  project: Project, api: (b: Record<string, unknown>) => Promise<Record<string, unknown>>,
  notify: (msg: string, tone?: 'ok' | 'error') => void, onRefresh: () => void,
) {
  const restoring = Boolean(project.archived);
  const ask = restoring
    ? `Restore ${project.name}? It comes back everywhere: the deal reopens, paused recurring invoices start again and its OneDrive files move back.`
    : `Archive ${project.name}? Everything is kept, but it leaves every list: its deal closes, recurring invoices pause, open questionnaires, file requests, palettes and posts stop showing, and its OneDrive files move to ${project.name}/Archive. Restore undoes it.`;
  if (!confirm(ask)) return;
  const res = await api({ action: 'archive_project', id: project.id, archived: !restoring });
  if (res.error || res.ok === false) { notify(String(res.error ?? 'Could not do that'), 'error'); return; }
  const d = (res.data ?? {}) as Record<string, number | boolean>;
  const bits = restoring
    ? [d.dealReopened && 'deal reopened', d.resumed && `${d.resumed} recurring invoice${d.resumed === 1 ? '' : 's'} restarted`, d.moved && `${d.moved} OneDrive item${d.moved === 1 ? '' : 's'} moved back`]
    : [d.dealClosed && 'deal closed', d.paused && `${d.paused} recurring invoice${d.paused === 1 ? '' : 's'} paused`, d.moved && `${d.moved} OneDrive item${d.moved === 1 ? '' : 's'} moved to Archive`,
       d.unpaid && `${d.unpaid} unpaid invoice${d.unpaid === 1 ? '' : 's'} still open`];
  if (!restoring && d.saved === false) { notify(`${project.name} archived · run migration 096 so archiving also closes its deal, pauses recurring invoices and moves its OneDrive files`); onRefresh(); return; }
  notify(`${project.name} ${restoring ? 'restored' : 'archived'}${bits.filter(Boolean).length ? ` · ${bits.filter(Boolean).join(' · ')}` : ''}`);
  onRefresh();
}

const DEFAULT_STAGES: Stage[] = [
  { key: 'kickoff', label: 'Kickoff' },
  { key: 'in_progress', label: 'In Progress' },
  { key: 'review', label: 'Review' },
  { key: 'completed', label: 'Completed' },
];

/** Name, stages (what the client sees as steps) and the current one; archive or delete. */
function ProjectDetails({ project, api, onRefresh, onDeleted }: {
  project: Project; api: (b: Record<string, unknown>) => Promise<Record<string, unknown>>; onRefresh: () => void; onDeleted: () => void;
}) {
  const { notify } = useCrm();
  const [editData, setEditData] = useState<Partial<Project>>({});
  const [saving, setSaving] = useState(false);
  const [saveErr, setSaveErr] = useState('');
  const [stages, setStages] = useState<Stage[]>(project.stages?.length ? project.stages : DEFAULT_STAGES);
  const dirty = Object.keys(editData).length > 0 || JSON.stringify(stages) !== JSON.stringify(project.stages?.length ? project.stages : DEFAULT_STAGES);

  async function handleSave() {
    setSaving(true);
    setSaveErr('');
    const r = await api({
      action: 'update_project',
      id: project.id,
      name: (editData.name ?? project.name).trim() || project.name,
      status: editData.status ?? project.status,
      progress: project.progress,
      stages,
    }) as { error?: string };
    setSaving(false);
    if (r.error) { setSaveErr(r.error); return; }
    setEditData({});
    onRefresh();
  }

  function addStage() {
    setStages(s => [...s, { key: `stage_${Date.now()}`, label: 'New Stage' }]);
  }
  function renameStage(key: string, label: string) {
    setStages(s => s.map(st => st.key === key ? { ...st, label } : st));
  }
  function deleteStage(key: string) {
    setStages(s => {
      const remaining = s.filter(st => st.key !== key);
      if ((editData.status ?? project.status) === key && remaining.length) {
        setEditData(d => ({ ...d, status: remaining[0].key }));
      }
      return remaining;
    });
  }

  return (
    <div style={{ padding: 16, background: '#fff', borderBottom: '1px solid var(--a-border)' }}>
      <SubSectionHead title="Project Details" action={
        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          {saveErr && <span style={{ fontFamily: F.inter, fontSize: 11, color: PINK, maxWidth: 200, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={saveErr}>⚠ {saveErr}</span>}
          <Btn onClick={handleSave} disabled={saving || !dirty} style={{ padding: '4px 12px', fontSize: 12 }}>{saving ? 'Saving…' : 'Save'}</Btn>
          <Btn variant="ghost" style={{ padding: '4px 12px', fontSize: 12 }} onClick={() => archiveOrRestore(project, api, notify, onRefresh)}>{project.archived ? 'Restore' : 'Archive'}</Btn>
          <Btn variant="danger" style={{ padding: '4px 12px', fontSize: 12 }} onClick={async () => {
            if (!confirm(`Delete ${project.name} for good? Everything filed under it goes too: checklist, work log, reports, questionnaires, file requests, palettes, content posts, files and drafts, milestones, requests, activity, recurring and unpaid invoices. Paid invoices stay as payment records, and its OneDrive files move to ${project.name}/Archive.\n\nTo hide it but keep everything, use Archive instead.`)) return;
            const res = await api({ action: 'delete_project', id: project.id });
            if (res.error) { notify(String(res.error), 'error'); return; }
            const d = (res.data ?? {}) as { removed?: number; keptPaid?: number; dealClosed?: boolean };
            notify(`${project.name} deleted${d.removed ? ` · ${d.removed} item${d.removed === 1 ? '' : 's'} with it` : ''}${d.keptPaid ? ` · ${d.keptPaid} paid invoice${d.keptPaid === 1 ? '' : 's'} kept` : ''}${d.dealClosed ? ' · deal closed' : ''}`);
            onDeleted();
          }}>Delete</Btn>
        </div>
      } />
            {/* Name: renaming takes its files, requests, invoices and activity along. */}
            <div style={{ marginBottom: 16 }}>
              <label style={LABEL}>Name</label>
              <input style={INPUT} value={editData.name ?? project.name} onChange={(e) => setEditData(d => ({ ...d, name: e.target.value }))} />
            </div>

            {/* Stage management */}
            <div style={{ marginBottom: 16 }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 }}>
                <label style={{ ...LABEL, margin: 0 }}>Stages</label>
                <button type="button" onClick={addStage} style={{ fontFamily: F.inter, fontSize: 11, fontWeight: 700, color: PINK, background: '#ffffff', border: '1px solid #e50586', borderRadius: 6, padding: '3px 10px', cursor: 'pointer' }}>+ Add Stage</button>
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginBottom: 10 }}>
                {stages.map((st, idx) => {
                  const currentStatus = editData.status ?? project.status;
                  const activeIdx = stages.findIndex(s => s.key === currentStatus);
                  const isCurrent = currentStatus === st.key;
                  const isPast    = activeIdx > idx;
                  const accent    = project.color || PINK;
                  return (
                    <div key={st.key} style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                      <button type="button" onClick={() => setEditData(d => ({ ...d, status: st.key }))}
                        style={{ flexShrink: 0, width: 28, height: 28, borderRadius: 6, cursor: 'pointer', border: isCurrent ? `2px solid ${accent}` : isPast ? `1.5px solid ${accent}55` : '1px solid var(--a-border)', background: isCurrent ? accent : isPast ? `${accent}22` : '#f5f5f5', fontFamily: F.inter, fontSize: 10, fontWeight: 800, color: isCurrent ? '#fff' : isPast ? accent : '#808080' }}>
                        {String(idx + 1).padStart(2, '0')}
                      </button>
                      <input
                        style={{ ...INPUT, flex: 1 }}
                        value={st.label}
                        onChange={e => renameStage(st.key, e.target.value)}
                        placeholder="Stage name"
                      />
                      <button type="button" onClick={() => deleteStage(st.key)} disabled={stages.length <= 1}
                        style={{ flexShrink: 0, background: 'none', border: 'none', cursor: stages.length <= 1 ? 'default' : 'pointer', color: stages.length <= 1 ? '#e5e5e5' : '#bfbfbf', fontSize: 16, lineHeight: 1, padding: '0 4px' }}>
                        ×
                      </button>
                    </div>
                  );
                })}
              </div>
              <label style={{ ...LABEL, marginBottom: 6 }}>Active Stage</label>
              <div style={{ display: 'grid', gridTemplateColumns: `repeat(${Math.min(stages.length, 4)}, 1fr)`, gap: 6 }}>
                {stages.map((st, idx) => {
                  const currentStatus = editData.status ?? project.status;
                  const activeIdx = stages.findIndex(s => s.key === currentStatus);
                  const isCurrent = currentStatus === st.key;
                  const isPast    = activeIdx > idx;
                  const accent    = project.color || PINK;
                  return (
                    <button key={st.key} type="button" onClick={() => setEditData(d => ({ ...d, status: st.key }))}
                      style={{ borderRadius: 8, padding: '10px 8px', textAlign: 'center', cursor: 'pointer', background: isCurrent ? accent : isPast ? `${accent}22` : '#f5f5f5', border: isCurrent ? `2px solid ${accent}` : isPast ? `1.5px solid ${accent}55` : '1px solid var(--a-border)', opacity: (!isCurrent && !isPast) ? 0.6 : 1, transition: 'all .15s' }}>
                      <div style={{ fontFamily: F.inter, fontSize: 10, fontWeight: 800, color: isCurrent ? '#fff' : isPast ? accent : '#808080', marginBottom: 3 }}>{String(idx + 1).padStart(2, '0')}</div>
                      <div style={{ fontFamily: F.inter, fontSize: 12, fontWeight: isCurrent ? 700 : 500, color: isCurrent ? '#fff' : isPast ? accent : '#808080' }}>{st.label}</div>
                    </button>
                  );
                })}
              </div>
            </div>

    </div>
  );
}

// ── Per-project sub-sections ───────────────────────────────────────────────────
type SubProps = { project: Project; clientId: string; api: (b: Record<string, unknown>) => Promise<Record<string, unknown>>; onRefresh: () => void; };

function ProjectSubProposals({ project, proposals, clientId, reminders, api, onRefresh }: SubProps & { proposals: Proposal[]; reminders?: ReminderLog[] }) {
  const { remind, dialog } = usePortalReminder(api, onRefresh);
  const router = useRouter();
  const [starting,          setStarting]          = useState(false);
  const [uploading,         setUploading]         = useState(false);
  const [uploadingSignedId, setUploadingSignedId] = useState<string | null>(null);
  const [error,             setError]             = useState('');

  // Opens the proposal builder with this client chosen, the project's name as
  // the title, and the project's deal attached.
  async function startProposal() {
    setStarting(true); setError('');
    const r = await api({ action: 'proposal_recipient', clientId }) as { error?: string; data?: { id?: string } };
    if (r.error || !r.data?.id) { setError(r.error ?? 'Could not start a proposal'); setStarting(false); return; }
    const q = new URLSearchParams({ client: r.data.id, title: project.name });
    if (project.crm_deal_id) q.set('deal', project.crm_deal_id);
    router.push(`/admin/crm/proposals/new?${q}`);
  }
  const STATUS_STYLE: Record<string, { bg: string; color: string }> = { pending: { bg: ORANGE, color: DARK }, signed: { bg: GREEN, color: DARK } };

  async function handleFile(file: File) {
    if (file.size > 50 * 1024 * 1024) { setError('File must be under 50 MB'); return; }
    setUploading(true); setError('');
    try {
      const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, '_');
      const path = await directUpload(api, file, `proposals/${clientId}/${Date.now()}-${safeName}`);
      const r = await api({ action: 'upload_proposal', clientId, projectId: project.id, name: file.name, path }) as { error?: string };
      if (r.error) setError(r.error); else onRefresh();
    } catch (e) { setError(e instanceof Error ? e.message : 'Upload failed — please try again.'); }
    finally { setUploading(false); }
  }

  async function handleUploadSigned(proposal: Proposal, file: File) {
    if (file.size > 50 * 1024 * 1024) { setError('File must be under 50 MB'); return; }
    setUploadingSignedId(proposal.id); setError('');
    try {
      const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, '_');
      const path = await directUpload(api, file, `proposals/${clientId}/signed/${Date.now()}-${safeName}`, true);
      const r = await api({ action: 'upload_signed_proposal', id: proposal.id, path }) as { error?: string };
      if (r.error) setError(r.error); else onRefresh();
    } catch (e) { setError(e instanceof Error ? e.message : 'Upload failed — please try again.'); }
    finally { setUploadingSignedId(null); }
  }

  function pickSignedFile(proposal: Proposal) {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.pdf,.doc,.docx';
    input.onchange = (e) => {
      const file = (e.target as HTMLInputElement).files?.[0];
      if (file) handleUploadSigned(proposal, file);
    };
    input.click();
  }

  return (
    <div style={{ padding: 16, background: 'var(--a-surface-2)', borderBottom: '1px solid var(--a-border)' }}>
      <SubSectionHead title="Proposal" action={<Btn style={{ padding: '3px 8px', fontSize: 11 }} disabled={starting} onClick={startProposal}>{starting ? 'Opening…' : '+ New proposal'}</Btn>} />
      <p style={{ fontFamily: F.inter, fontSize: 12, color: '#808080', margin: '0 0 8px' }}>Or upload a PDF made somewhere else:</p>
      <DropZone onFile={handleFile} accept=".pdf,.doc,.docx" uploading={uploading} />
      <ErrorMsg msg={error} />
      {dialog}
      {proposals.length > 0 && (
        <div style={{ marginTop: 10, display: 'flex', flexDirection: 'column', gap: 6 }}>
          {proposals.map((p) => {
            const s = STATUS_STYLE[p.status] ?? STATUS_STYLE.pending;
            const signingThis = uploadingSignedId === p.id;
            return (
              <div key={p.id} style={{ border: '1px solid var(--a-border)', borderRadius: 8, padding: '10px 14px', display: 'flex', alignItems: 'flex-start', gap: 8, flexWrap: 'wrap', background: '#fff' }}>
                <div style={{ width: 28, height: 28, borderRadius: 6, background: '#f5f5f5', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0, marginTop: 2 }}>
                  <svg width="13" height="13" viewBox="0 0 16 16" fill="none"><path d="M3 2h7l3 3v9H3V2z" stroke="#808080" strokeWidth="1.2"/><path d="M10 2v3h3" stroke="#808080" strokeWidth="1.2"/></svg>
                </div>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontFamily: F.inter, fontSize: 13, fontWeight: 700, color: DARK, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{p.name}</div>
                  {p.signed_file_url ? (
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 6, flexWrap: 'wrap' }}>
                      <a href={p.signed_file_url} target="_blank" rel="noopener noreferrer" download style={{ fontFamily: F.inter, fontSize: 11, fontWeight: 700, color: '#141414', textDecoration: 'none', background: '#ffffff', padding: '2px 8px', borderRadius: 6 }}>↓ Signed</a>
                      <Btn variant="ghost" style={{ padding: '2px 8px', fontSize: 11 }} onClick={() => pickSignedFile(p)} disabled={signingThis}>{signingThis ? '…' : 'Replace'}</Btn>
                    </div>
                  ) : (
                    <div style={{ marginTop: 6 }}>
                      <Btn variant="ghost" style={{ padding: '2px 8px', fontSize: 11, borderColor: '#141414', color: '#141414' }} onClick={() => pickSignedFile(p)} disabled={signingThis}>{signingThis ? 'Uploading…' : '↑ Upload Signed'}</Btn>
                    </div>
                  )}
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap', flexShrink: 0 }}>
                  <span style={{ fontFamily: F.inter, fontSize: 11, fontWeight: 700, background: s.bg, color: s.color, padding: '2px 8px', borderRadius: 999, textTransform: 'capitalize' }}>{p.status}</span>
                  <a href={p.file_url} target="_blank" rel="noopener noreferrer" style={{ fontFamily: F.inter, fontSize: 12, fontWeight: 700, color: BLUE, textDecoration: 'none' }}>Original ↗</a>
                  {p.status !== 'signed' && (
                    <Btn variant="ghost" style={{ padding: '3px 8px', fontSize: 11 }} title={lastRemindedLabel(reminders, 'portal_proposal', p.id) ?? 'Not reminded yet'} onClick={() => remind({ kind: 'portal_proposal', id: p.id }, 'Remind about proposal')}>Remind</Btn>
                  )}
                  <Btn variant="ghost" style={{ padding: '3px 8px', fontSize: 11 }} onClick={async () => { const next = p.status === 'pending' ? 'signed' : 'pending'; await api({ action: 'set_proposal_status', id: p.id, status: next }); onRefresh(); }}>{p.status === 'pending' ? 'Mark Signed' : 'Mark Pending'}</Btn>
                  <Btn variant="danger" style={{ padding: '3px 8px', fontSize: 11 }} onClick={async () => { if (!confirm('Delete?')) return; await api({ action: 'delete_proposal', id: p.id }); onRefresh(); }}>Delete</Btn>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

// Files: drafts (the client only sees a watermarked preview) and final copies,
// which can stay locked until one of the project's invoices is paid (073).
const IMAGE_FILE = /\.(png|jpe?g|webp|gif|avif|tiff?|svg)$/i;

function ProjectSubFiles({ project, files, invoices, clientId, api, onRefresh }: SubProps & { files: PortalFile[]; invoices: Invoice[] }) {
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState('');
  const [stage, setStage] = useState<'draft' | 'final'>('draft');
  const [unlock, setUnlock] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const unpaid = invoices.filter((i) => i.status !== 'paid');
  const invoiceLabel = (id: string | null | undefined) => invoices.find((i) => i.id === id)?.invoice_number ?? 'the invoice';
  const isPaid = (id: string | null | undefined) => invoices.find((i) => i.id === id)?.status === 'paid';

  async function handleFile(file: File) {
    if (file.size > 50 * 1024 * 1024) { setError('File must be under 50 MB'); return; }
    if (stage === 'draft' && !IMAGE_FILE.test(file.name)) { setError('Drafts need an image (PNG, JPG, WebP or SVG) so they can be watermarked. Export the artboard as a PNG.'); return; }
    setUploading(true); setError('');
    try {
      const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, '_');
      const path = await directUpload(api, file, `client-files/${clientId}/${Date.now()}-${safeName}`);
      const r = await api({ action: 'upload_file', clientId, name: file.name, projectName: project.name, path, stage, unlockInvoiceId: stage === 'final' ? unlock || null : null }) as { error?: string };
      if (r.error) setError(r.error); else onRefresh();
    } catch (e) { setError(e instanceof Error ? e.message : 'Upload failed — please try again.'); }
    finally { setUploading(false); }
  }

  async function change(f: PortalFile, next: 'draft' | 'final', unlockInvoiceId: string | null) {
    setBusy(f.id); setError('');
    const r = await api({ action: 'set_file_stage', id: f.id, stage: next, unlockInvoiceId }) as { error?: string };
    setBusy(null);
    if (r.error) setError(r.error); else onRefresh();
  }

  const chip = (on: boolean): React.CSSProperties => ({
    fontFamily: F.inter, fontSize: 12, fontWeight: 700, padding: '6px 14px', borderRadius: 999, cursor: 'pointer',
    border: `1.5px solid ${on ? DARK : 'var(--a-border)'}`, background: on ? DARK : '#fff', color: on ? '#fff' : DARK,
  });

  return (
    <div style={{ padding: 16, background: 'var(--a-surface-2)', borderBottom: '1px solid var(--a-border)' }}>
      <SubSectionHead title="Files" />
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center', marginBottom: 8 }}>
        <span style={{ fontFamily: F.inter, fontSize: 12, fontWeight: 700, color: DARK }}>Send as</span>
        <button type="button" style={chip(stage === 'draft')} onClick={() => setStage('draft')}>Draft</button>
        <button type="button" style={chip(stage === 'final')} onClick={() => setStage('final')}>Final copy</button>
        {stage === 'final' && (
          <select value={unlock} onChange={(e) => setUnlock(e.target.value)} style={{ fontFamily: F.inter, fontSize: 12, padding: '6px 10px', borderRadius: 999, border: '1.5px solid var(--a-border)', background: '#fff' }}>
            <option value="">Download right away</option>
            {unpaid.map((i) => <option key={i.id} value={i.id}>Locked until {i.invoice_number} is paid</option>)}
          </select>
        )}
      </div>
      <p style={{ fontFamily: F.inter, fontSize: 12, color: '#808080', margin: '0 0 10px', lineHeight: 1.5 }}>
        {stage === 'draft'
          ? 'They see a watermarked preview with their name on it. No download, no original. Images only (PNG, JPG, WebP, SVG).'
          : unlock
            ? `They see a watermarked preview until ${invoiceLabel(unlock)} is paid in full, then it unlocks and they're told.`
            : 'They can download it as soon as it is uploaded.'}
      </p>
      <DropZone onFile={handleFile} uploading={uploading} maxMB={50}
        accept={stage === 'draft' ? '.png,.jpg,.jpeg,.webp,.svg,.gif,.avif,.tif,.tiff' : '.svg,.png,.jpg,.jpeg,.webp,.gif,.avif,.tif,.tiff,.pdf,.ai,.eps,.psd,.zip,.doc,.docx,.csv,.mp4,.mov,.ttf,.otf,.woff,.woff2'} />
      <ErrorMsg msg={error} />
      {files.length > 0 && (
        <div style={{ marginTop: 10, display: 'flex', flexDirection: 'column', gap: 6 }}>
          {files.map((f) => {
            const draft = f.stage === 'draft';
            const locked = !draft && !!f.unlock_invoice_id && !isPaid(f.unlock_invoice_id);
            const badge = draft
              ? { text: 'Draft', bg: ORANGE, color: '#fff' }
              : locked ? { text: `Final · Locked until ${invoiceLabel(f.unlock_invoice_id)} is paid`, bg: PINK, color: '#fff' }
              : { text: 'Final', bg: GREEN, color: DARK };
            return (
              <div key={f.id} style={{ border: '1px solid var(--a-border)', borderRadius: 8, padding: '10px 14px', display: 'flex', alignItems: 'center', gap: 8, background: '#fff', flexWrap: 'wrap' }}>
                <div style={{ flex: 1, minWidth: 160 }}>
                  <div style={{ fontFamily: F.inter, fontSize: 13, fontWeight: 700, color: DARK, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{f.name}</div>
                  <span style={{ display: 'inline-block', marginTop: 4, fontFamily: F.inter, fontSize: 11, fontWeight: 700, padding: '2px 8px', borderRadius: 999, background: badge.bg, color: badge.color }}>{badge.text}</span>
                  {f.reaction && (
                    <span style={{ display: 'inline-block', marginTop: 4, marginLeft: 6, fontFamily: F.inter, fontSize: 11, fontWeight: 700, padding: '2px 8px', borderRadius: 999, background: f.reaction === 'like' ? GREEN : PINK, color: f.reaction === 'like' ? DARK : '#fff' }}>
                      {f.reaction === 'like' ? 'They like it' : 'Not for them'}
                    </span>
                  )}
                </div>
                <a href={f.file_url} target="_blank" rel="noopener noreferrer" style={{ fontFamily: F.inter, fontSize: 12, fontWeight: 700, color: BLUE, textDecoration: 'none' }}>Original ↗</a>
                {(draft || locked) && f.preview_url && (
                  <a href={f.preview_url} target="_blank" rel="noopener noreferrer" style={{ fontFamily: F.inter, fontSize: 12, fontWeight: 700, color: BLUE, textDecoration: 'none' }}>What they see ↗</a>
                )}
                {draft ? (
                  <select disabled={busy === f.id} value="" onChange={(e) => { if (e.target.value) change(f, 'final', e.target.value === 'now' ? null : e.target.value); }}
                    style={{ fontFamily: F.inter, fontSize: 12, padding: '4px 8px', borderRadius: 999, border: '1.5px solid var(--a-border)', background: '#fff' }}>
                    <option value="">{busy === f.id ? 'Saving…' : 'Mark final…'}</option>
                    <option value="now">Final — download right away</option>
                    {unpaid.map((i) => <option key={i.id} value={i.id}>Final — locked until {i.invoice_number} is paid</option>)}
                  </select>
                ) : (
                  <select disabled={busy === f.id} value="" onChange={(e) => {
                    const v = e.target.value; if (!v) return;
                    if (v === 'draft') change(f, 'draft', null); else change(f, 'final', v === 'unlock' ? null : v);
                  }} style={{ fontFamily: F.inter, fontSize: 12, padding: '4px 8px', borderRadius: 999, border: '1.5px solid var(--a-border)', background: '#fff' }}>
                    <option value="">{busy === f.id ? 'Saving…' : 'Change…'}</option>
                    {locked && <option value="unlock">Unlock now</option>}
                    {unpaid.filter((i) => i.id !== f.unlock_invoice_id).map((i) => <option key={i.id} value={i.id}>Lock until {i.invoice_number} is paid</option>)}
                    {IMAGE_FILE.test(f.name) && <option value="draft">Back to draft</option>}
                  </select>
                )}
                <Btn variant="danger" style={{ padding: '3px 8px', fontSize: 11 }} onClick={async () => { if (!confirm('Delete?')) return; await api({ action: 'delete_file', id: f.id }); onRefresh(); }}>Delete</Btn>
                {(draft || (f.comments?.length ?? 0) > 0) && <FileThread file={f} api={api} onRefresh={onRefresh} />}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

/** The client's comments on a draft (074), with a reply box. */
function FileThread({ file, api, onRefresh }: { file: PortalFile; api: SubProps['api']; onRefresh: () => void }) {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const comments = file.comments ?? [];
  async function reply() {
    if (!text.trim()) return;
    setBusy(true); setError('');
    const r = await api({ action: 'reply_file_comment', fileId: file.id, body: text.trim() }) as { error?: string };
    setBusy(false);
    if (r.error) setError(r.error); else { setText(''); onRefresh(); }
  }
  return (
    <div style={{ flexBasis: '100%', display: 'flex', flexDirection: 'column', gap: 6, borderTop: '1px solid var(--a-border)', paddingTop: 8 }}>
      {comments.length === 0 && <span style={{ fontFamily: F.inter, fontSize: 12, color: '#808080' }}>No comments yet.</span>}
      {comments.map((c) => (
        <div key={c.id} style={{ alignSelf: c.author === 'admin' ? 'flex-end' : 'flex-start', maxWidth: '85%', background: c.author === 'admin' ? DARK : '#f2f2f2', color: c.author === 'admin' ? '#fff' : DARK, borderRadius: 12, padding: '6px 10px', fontFamily: F.inter, fontSize: 12, lineHeight: 1.45, whiteSpace: 'pre-wrap' }}>
          <strong style={{ display: 'block', fontSize: 10 }}>{c.author === 'admin' ? 'You' : 'Client'} · {new Date(c.created_at).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}</strong>
          {c.body}
        </div>
      ))}
      <div style={{ display: 'flex', gap: 6 }}>
        <input value={text} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') void reply(); }} maxLength={2000} placeholder="Reply to their comments"
          style={{ flex: 1, minWidth: 0, fontFamily: F.inter, fontSize: 12, padding: '6px 10px', borderRadius: 999, border: '1.5px solid var(--a-border)' }} />
        <Btn disabled={busy || !text.trim()} onClick={() => void reply()} style={{ padding: '4px 12px', fontSize: 12 }}>{busy ? 'Sending…' : 'Reply'}</Btn>
      </div>
      <ErrorMsg msg={error} />
    </div>
  );
}

function ProjectSubMilestones({ project, milestones, clientId, api, onRefresh }: SubProps & { milestones: Milestone[] }) {
  const [title, setTitle] = useState('');
  const [dueDate, setDueDate] = useState('');
  const [color, setColor] = useState(PINK);
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState('');
  const [showForm, setShowForm] = useState(false);

  async function handleAdd(e: React.FormEvent) {
    e.preventDefault();
    if (!title) { setError('Title required'); return; }
    setAdding(true); setError('');
    const r = await api({ action: 'add_milestone', clientId, project_name: project.name, title, due_date: dueDate, color }) as { error?: string };
    if (r.error) { setError(r.error); setAdding(false); return; }
    setTitle(''); setDueDate(''); setColor(PINK); setShowForm(false); setAdding(false); onRefresh();
  }

  return (
    <div style={{ padding: 16, background: 'var(--a-surface-2)', borderBottom: '1px solid var(--a-border)' }}>
      <SubSectionHead title="Milestones" action={<Btn style={{ padding: '3px 8px', fontSize: 11 }} onClick={() => setShowForm(!showForm)}>{showForm ? 'Cancel' : '+ Add'}</Btn>} />
      {showForm && (
        <form onSubmit={handleAdd} style={{ background: '#fff', borderRadius: 8, border: '1px solid var(--a-border)', padding: 14, marginBottom: 10, display: 'flex', flexDirection: 'column', gap: 10 }}>
          <FormGrid>
            <FormRow label="Title *"><input style={INPUT} value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Final Delivery" /></FormRow>
            <FormRow label="Due Date"><input style={INPUT} type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} /></FormRow>
          </FormGrid>
          <FormRow label="Color"><ColorPicker value={color} onChange={setColor} /></FormRow>
          <div><Btn type="submit" disabled={adding} style={{ padding: '5px 12px', fontSize: 12 }}>{adding ? 'Adding…' : 'Add'}</Btn><ErrorMsg msg={error} /></div>
        </form>
      )}
      {milestones.length === 0 ? (
        <p style={{ fontFamily: F.inter, fontSize: 13, color: '#bfbfbf', margin: '4px 0 0' }}>No milestones yet.</p>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          {milestones.map((m) => (
            <div key={m.id} style={{ border: '1px solid var(--a-border)', borderRadius: 8, padding: '10px 14px', display: 'flex', alignItems: 'center', gap: 8, background: '#fff', flexWrap: 'wrap' }}>
              <input type="checkbox" checked={m.completed} onChange={() => { api({ action: 'update_milestone', id: m.id, title: m.title, due_date: m.due_date, completed: !m.completed }); onRefresh(); }} style={{ width: 14, height: 14, cursor: 'pointer', accentColor: GREEN }} />
              <div style={{ width: 8, height: 8, borderRadius: '50%', background: m.color, flexShrink: 0 }} />
              <span style={{ flex: 1, fontFamily: F.inter, fontSize: 13, fontWeight: 700, color: m.completed ? '#bfbfbf' : DARK, textDecoration: m.completed ? 'line-through' : 'none' }}>{m.title}</span>
              {m.due_date && <span style={{ fontFamily: F.inter, fontSize: 11, color: '#808080', background: '#f5f5f5', padding: '2px 8px', borderRadius: 999 }}>{fmtDate(m.due_date)}</span>}
              <Btn variant="danger" style={{ padding: '3px 8px', fontSize: 11 }} onClick={async () => { if (!confirm('Delete?')) return; await api({ action: 'delete_milestone', id: m.id }); onRefresh(); }}>Delete</Btn>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function ProjectSubActivity({ project, activity, clientId, api, onRefresh }: SubProps & { activity: Activity[] }) {
  const [text, setText] = useState('');
  const [dotColor, setDotColor] = useState(GREEN);
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState('');
  const [showForm, setShowForm] = useState(false);

  async function handleAdd(e: React.FormEvent) {
    e.preventDefault();
    if (!text) { setError('Text required'); return; }
    setAdding(true); setError('');
    const r = await api({ action: 'add_activity', clientId, text, dot_color: dotColor, project_name: project.name }) as { error?: string };
    if (r.error) { setError(r.error); setAdding(false); return; }
    setText(''); setDotColor(GREEN); setShowForm(false); setAdding(false); onRefresh();
  }

  return (
    <div style={{ padding: 16, background: 'var(--a-surface-2)' }}>
      <SubSectionHead title="Activity" action={<Btn style={{ padding: '3px 8px', fontSize: 11 }} onClick={() => setShowForm(!showForm)}>{showForm ? 'Cancel' : '+ Add'}</Btn>} />
      {showForm && (
        <form onSubmit={handleAdd} style={{ background: '#fff', borderRadius: 8, border: '1px solid var(--a-border)', padding: 14, marginBottom: 10, display: 'flex', flexDirection: 'column', gap: 10 }}>
          <FormRow label="Activity Text *"><input style={INPUT} value={text} onChange={(e) => setText(e.target.value)} placeholder="Project kicked off" /></FormRow>
          <FormRow label="Dot Color"><ColorPicker value={dotColor} onChange={setDotColor} /></FormRow>
          <div><Btn type="submit" disabled={adding} style={{ padding: '5px 12px', fontSize: 12 }}>{adding ? 'Adding…' : 'Add'}</Btn><ErrorMsg msg={error} /></div>
        </form>
      )}
      {activity.length === 0 ? (
        <p style={{ fontFamily: F.inter, fontSize: 13, color: '#bfbfbf', margin: '4px 0 0' }}>No activity yet.</p>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          {activity.map((item, i) => (
            <div key={item.id} style={{ display: 'flex', alignItems: 'flex-start', gap: 10, paddingBottom: i < activity.length - 1 ? 10 : 0, borderBottom: i < activity.length - 1 ? '1px solid var(--a-border)' : 'none' }}>
              <div style={{ width: 8, height: 8, borderRadius: '50%', background: item.dot_color, flexShrink: 0, marginTop: 4 }} />
              <div style={{ flex: 1 }}>
                <span style={{ fontFamily: F.inter, fontSize: 13, color: DARK }}>{item.text}</span>
                <span style={{ fontFamily: F.inter, fontSize: 11, color: '#bfbfbf', marginLeft: 8 }}>{relTime(item.created_at)}</span>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

// ── Per-project: Invoices ─────────────────────────────────────────────────────
const EST_STATUS: Record<string, { label: string; bg: string; fg: string }> = {
  draft: { label: 'Draft', bg: '#f1f0ef', fg: DARK }, sent: { label: 'Sent', bg: '#3943b7', fg: '#fff' },
  accepted: { label: 'Accepted', bg: '#0cf574', fg: DARK }, declined: { label: 'Declined', bg: '#e50586', fg: '#fff' },
  invoiced: { label: 'Invoiced', bg: DARK, fg: '#fff' },
};

function ProjectSubInvoices({ project, invoices, estimates = [], clientId, data, api, onRefresh, title = 'Estimates & invoices', action, bare = false }: SubProps & { invoices: Invoice[]; estimates?: ClientEstimate[]; data: ClientData; title?: string; action?: React.ReactNode; /** Just the rows (an invoice's own page). */ bare?: boolean }) {
  const { remind, dialog } = usePortalReminder(api, onRefresh);
  const [editId,    setEditId]    = useState<string | null>(null);
  const [editVals,  setEditVals]  = useState<Partial<Invoice>>({});
  const [saving,    setSaving]    = useState(false);
  const [markingPaid, setMarkingPaid] = useState<string | null>(null);

  async function handleMarkPaid(inv: Invoice) {
    setMarkingPaid(inv.id);
    await api({ action: 'update_invoice', id: inv.id, status: 'paid' });
    setMarkingPaid(null); onRefresh();
  }

  // Deposit invoices (migration 048): a deposit paid some other way, and turning on the rest.
  async function handleDepositPaid(inv: Invoice) {
    setMarkingPaid(inv.id);
    await api({ action: 'mark_deposit_paid', id: inv.id });
    setMarkingPaid(null); onRefresh();
  }

  async function handleNextPaymentPaid(inv: Invoice) {
    setMarkingPaid(inv.id);
    const r = await api({ action: 'mark_next_payment_paid', id: inv.id }) as { error?: string };
    setMarkingPaid(null);
    if (r.error) { alert(r.error); return; }
    onRefresh();
  }

  async function handleOpenBalance(inv: Invoice) {
    const d = new Date(); d.setDate(d.getDate() + 14);
    const due = window.prompt('When is the balance due? (YYYY-MM-DD)\nThe client gets an email (and a text if opted in) saying it’s ready to pay.', d.toISOString().slice(0, 10));
    if (!due) return;
    const r = await api({ action: 'open_balance', id: inv.id, due_date: due.trim() }) as { error?: string };
    if (r.error) { alert(r.error); return; }
    onRefresh();
  }

  async function handleMakeRecurring(inv: Invoice) {
    const presetKey = window.prompt(
      `Set up recurring schedule for ${fmtAmount(inv.amount_cents)}.\nFrequency:\n  w = Weekly\n  2w = Every 2 weeks\n  m = Monthly\n  2m = Every 2 months\n  q = Quarterly\n  6m = Every 6 months\n  y = Yearly\n\nEnter shortcut:`,
      'm',
    );
    if (!presetKey) return;
    const shortcuts: Record<string, string> = { w:'weekly','2w':'biweekly', m:'monthly','2m':'bimonthly', q:'quarterly','6m':'semiannual', y:'yearly' };
    const key = shortcuts[presetKey.trim().toLowerCase()] || presetKey.trim().toLowerCase();
    const preset = FREQUENCY_PRESETS.find(p => p.key === key) ?? FREQUENCY_PRESETS.find(p => p.key === 'monthly')!;
    const baseDate = inv.due_date || inv.invoice_date || todayIso();
    const next = addIntervalClient(baseDate, preset.count, preset.unit);
    const dayOfMonth = parseInt(next.slice(8, 10), 10);
    const sub = await api({ action: 'add_subscription', clientId, project_name: project.name || inv.project_name || '', invoice_prefix: extractPrefix(inv.invoice_number), amount_cents: inv.amount_cents, day_of_month: dayOfMonth, next_due_date: next, interval_count: preset.count, interval_unit: preset.unit }) as { error?: string; data?: { id?: string } };
    if (sub.error) { alert(sub.error); return; }
    // Link this invoice to the schedule so the button goes away (no duplicate schedules).
    if (sub.data?.id) await api({ action: 'update_invoice', id: inv.id, subscription_id: sub.data.id });
    onRefresh();
  }

  async function handleEditSave(inv: Invoice) {
    setSaving(true);
    await api({ action: 'update_invoice', id: inv.id, invoice_number: editVals.invoice_number ?? inv.invoice_number, project_name: project.name || inv.project_name, amount_cents: editVals.amount_cents !== undefined ? Number(editVals.amount_cents) : inv.amount_cents, due_date: editVals.due_date ?? inv.due_date, status: editVals.status ?? inv.status });
    setEditId(null); setEditVals({}); setSaving(false); onRefresh();
  }

  async function handleExportPDF(inv: Invoice) {
    const { generateInvoicePDF } = await import('@/lib/invoicePDF');
    await generateInvoicePDF(inv, [data.profile?.full_name, data.profile?.company_name].filter(Boolean).join(' · ') || null, { address: data.profile?.billing_address });
  }

  return (
    <div style={bare ? undefined : { padding: 16, background: 'var(--a-surface-2)', borderBottom: '1px solid var(--a-border)' }}>
      {dialog}
      {!bare && <SubSectionHead title={title} action={
        <span style={{ display: 'flex', gap: 6 }}>
          {action}
          <Link href={`/admin/invoices?mode=estimate&client=${clientId}&project=${encodeURIComponent(project.name)}`} className={p.btn} style={{ padding: '3px 8px', fontSize: 11 }}>+ Estimate</Link>
          <Link href={`/admin/invoices?mode=invoice&client=${clientId}&project=${encodeURIComponent(project.name)}`} className={`${p.btn} ${p.btnPrimary}`} style={{ padding: '3px 8px', fontSize: 11 }}>+ Invoice</Link>
        </span>
      } />}
      {estimates.length > 0 && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginBottom: 8 }}>
          {estimates.map((e) => {
            const st = EST_STATUS[e.status] ?? EST_STATUS.draft;
            return (
              <div key={e.id} style={{ border: '1px solid var(--a-border)', borderRadius: 8, padding: '10px 14px', display: 'flex', alignItems: 'center', gap: 8, background: '#fff', flexWrap: 'wrap' }}>
                <span style={{ fontFamily: F.inter, fontSize: 13, fontWeight: 700, color: DARK, minWidth: 70 }}>{e.estimate_number}</span>
                <span style={{ fontFamily: F.inter, fontSize: 13, fontWeight: 700, color: DARK, flex: 1 }}>{fmtAmount(e.total_cents)} <span style={{ fontWeight: 500, color: '#808080' }}>· estimate{e.sent_to ? ` · sent to ${e.sent_to}` : ''}</span></span>
                <span style={{ fontFamily: F.inter, fontSize: 11, fontWeight: 700, color: st.fg, background: st.bg, padding: '2px 8px', borderRadius: 999 }}>{st.label}</span>
                {e.status === 'declined' && e.decline_reason && <span style={{ flexBasis: '100%', fontFamily: F.inter, fontSize: 12, color: '#e50586' }}>“{e.decline_reason}”</span>}
                <Link href={`/admin/invoices?estimate=${e.id}`} className={p.btn} style={{ padding: '3px 8px', fontSize: 11 }}>Open</Link>
              </div>
            );
          })}
        </div>
      )}
      {invoices.length === 0 ? (
        <p style={{ fontFamily: F.inter, fontSize: 13, color: '#bfbfbf', margin: '4px 0 0' }}>{estimates.length ? 'No invoices yet.' : 'No estimates or invoices yet.'}</p>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          {invoices.map(inv => editId === inv.id ? (
            <div key={inv.id} style={{ border: '1px solid var(--a-border)', borderRadius: 8, padding: '10px 14px', background: '#fff', display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
              <input style={{ ...INPUT, width: 90 }} value={editVals.invoice_number ?? inv.invoice_number} onChange={e => setEditVals(d => ({ ...d, invoice_number: e.target.value }))} />
              <input style={{ ...INPUT, width: 90 }} type="number" value={editVals.amount_cents !== undefined ? editVals.amount_cents / 100 : inv.amount_cents / 100} onChange={e => setEditVals(d => ({ ...d, amount_cents: parseFloat(e.target.value) * 100 }))} />
              <input style={{ ...INPUT, width: 130 }} type="date" value={editVals.due_date ?? inv.due_date} onChange={e => setEditVals(d => ({ ...d, due_date: e.target.value }))} />
              <select style={{ ...SELECT, width: 100 }} value={editVals.status ?? inv.status} onChange={e => setEditVals(d => ({ ...d, status: e.target.value }))}><option value="due">Due</option><option value="paid">Paid</option><option value="overdue">Overdue</option></select>
              <Btn onClick={() => handleEditSave(inv)} disabled={saving} style={{ padding: '3px 10px', fontSize: 11 }}>{saving ? '…' : 'Save'}</Btn>
              <Btn variant="ghost" onClick={() => { setEditId(null); setEditVals({}); }} style={{ padding: '3px 8px', fontSize: 11 }}>✕</Btn>
            </div>
          ) : (
            <div key={inv.id} style={{ border: '1px solid var(--a-border)', borderRadius: 8, padding: '10px 14px', display: 'flex', alignItems: 'center', gap: 8, background: '#fff', flexWrap: 'wrap' }}>
              {bare
                ? <span style={{ fontFamily: F.inter, fontSize: 13, fontWeight: 700, color: DARK, minWidth: 70 }}>{inv.invoice_number}</span>
                : <Link href={`/admin/invoices/${inv.id}`} style={{ fontFamily: F.inter, fontSize: 13, fontWeight: 700, color: DARK, minWidth: 70 }} title="Open the invoice">{inv.invoice_number}</Link>}
              <span style={{ fontFamily: F.inter, fontSize: 13, fontWeight: 700, color: DARK, flex: 1 }}>{fmtAmount(inv.amount_cents)}</span>
              {inv.due_date && <span style={{ fontFamily: F.inter, fontSize: 11, color: '#808080', background: '#f5f5f5', padding: '2px 8px', borderRadius: 999 }}>Due {fmtDate(inv.due_date)}</span>}
              <Badge status={inv.status} />
              {depositLabel(inv) && (
                <span style={{ fontFamily: F.inter, fontSize: 11, fontWeight: 700, color: '#fff', background: dueNow(inv).kind === 'held' ? DARK : '#fd6100', padding: '2px 8px', borderRadius: 999 }}>
                  {depositLabel(inv)}{(() => { const d = dueNow(inv); return d.kind === 'pay' && d.of ? ` · ${fmtAmount(d.cents)} by ${fmtDate(d.dueDate ?? inv.due_date)}` : d.kind === 'pay' && inv.deposit_cents && !inv.deposit_paid_at ? ` · ${fmtAmount(inv.deposit_cents)} by ${fmtDate(inv.deposit_due_date ?? inv.due_date)}` : ''; })()}
                </span>
              )}
              {inv.subscription_id && <RecurringBadge />}
              {/* The client's answer in the portal (migration 058). */}
              {inv.accepted_at && !inv.declined_at && inv.status !== 'paid' && (
                <span style={{ fontFamily: F.inter, fontSize: 11, fontWeight: 700, color: DARK, background: '#0cf574', padding: '2px 8px', borderRadius: 999 }}>Accepted {fmtDate(inv.accepted_at)}</span>
              )}
              {inv.contract_hold_id && inv.status !== 'paid' && (
                <a href={`/admin/contracts?id=${inv.contract_hold_id}`} style={{ fontFamily: F.inter, fontSize: 11, fontWeight: 700, color: '#fff', background: '#3943b7', padding: '2px 8px', borderRadius: 999, textDecoration: 'none' }} title="Pay is locked until they sign their agreement">Waiting on contract</a>
              )}
              {inv.declined_at && (
                <span style={{ flexBasis: '100%', fontFamily: F.inter, fontSize: 12.5, color: '#fff', background: PINK, padding: '6px 10px', borderRadius: 10 }}>
                  Declined {fmtDate(inv.declined_at)}: “{inv.decline_reason}” · Pay is hidden and reminders are off until you reopen it.
                </span>
              )}
              {inv.status !== 'paid' && lastRemindedLabel(data.reminders, 'invoice', inv.id) && (
                <span style={{ fontFamily: F.inter, fontSize: 11, color: '#808080' }}>{lastRemindedLabel(data.reminders, 'invoice', inv.id)}</span>
              )}
              <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
                {/* Pay over time (069): the next payment, paid some other way. */}
                {(() => { const d = dueNow(inv); return d.kind === 'pay' && d.of ? (
                  <Btn onClick={() => handleNextPaymentPaid(inv)} disabled={markingPaid === inv.id} style={{ padding: '3px 8px', fontSize: 11, background: '#0cf574', color: DARK }}>{markingPaid === inv.id ? '…' : `Mark payment ${d.index! + 1} of ${d.of} paid`}</Btn>
                ) : null; })()}
                {inv.deposit_cents && !inv.deposit_paid_at && inv.status !== 'paid' && !(inv.installments as unknown[] | null)?.length && (
                  <Btn onClick={() => handleDepositPaid(inv)} disabled={markingPaid === inv.id} style={{ padding: '3px 8px', fontSize: 11, background: '#0cf574', color: DARK }}>{markingPaid === inv.id ? '…' : 'Mark deposit paid'}</Btn>
                )}
                {dueNow(inv).kind === 'held' && (
                  <Btn onClick={() => handleOpenBalance(inv)} style={{ padding: '3px 8px', fontSize: 11, background: PINK, color: '#fff' }}>Open balance</Btn>
                )}
                {inv.status !== 'paid' && (
                  <Btn onClick={() => handleMarkPaid(inv)} disabled={markingPaid === inv.id} style={{ padding: '3px 8px', fontSize: 11, background: '#0cf574', color: DARK }}>{markingPaid === inv.id ? '…' : inv.deposit_cents ? 'Mark all paid' : 'Mark Paid'}</Btn>
                )}
                {inv.declined_at && (
                  <Btn onClick={async () => {
                    if (!confirm(`Reopen ${inv.invoice_number}? It becomes payable again and they can accept or decline it. Edit it first if something needs changing.`)) return;
                    await api({ action: 'reopen_invoice', id: inv.id }); onRefresh();
                  }} style={{ padding: '3px 8px', fontSize: 11, background: PINK, color: '#fff' }}>Reopen</Btn>
                )}
                {inv.status !== 'paid' && dueNow(inv).kind !== 'held' && !inv.declined_at && (
                  <Btn variant="ghost" onClick={() => remind({ kind: 'invoice', id: inv.id }, `Remind about ${inv.invoice_number}`)} style={{ padding: '3px 8px', fontSize: 11 }} title={lastRemindedLabel(data.reminders, 'invoice', inv.id) ?? 'Not reminded yet'}>Remind</Btn>
                )}
                {!inv.subscription_id && (
                  <Btn variant="ghost" onClick={() => handleMakeRecurring(inv)} style={{ padding: '3px 8px', fontSize: 11 }} title="Set up monthly recurring schedule from this invoice">↻ Recurring</Btn>
                )}
                <Btn variant="ghost" onClick={() => handleExportPDF(inv)} style={{ padding: '3px 8px', fontSize: 11 }}>PDF</Btn>
                <Btn variant="ghost" onClick={() => { setEditId(inv.id); setEditVals({ invoice_number: inv.invoice_number, amount_cents: inv.amount_cents, due_date: inv.due_date, status: inv.status }); }} style={{ padding: '3px 8px', fontSize: 11 }}>Edit</Btn>
                <Btn variant="danger" onClick={async () => { if (!confirm('Delete invoice?')) return; await api({ action: 'delete_invoice', id: inv.id }); onRefresh(); }} style={{ padding: '3px 8px', fontSize: 11 }}>Delete</Btn>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

// ── Per-project: Requests ─────────────────────────────────────────────────────
function ProjectSubRequests({ project, requests, projects = [], clientId, api, onRefresh }: SubProps & { requests: Request[]; projects?: Project[] }) {
  const [showForm, setShowForm] = useState(false);
  const [title,    setTitle]    = useState('');
  const [type,     setType]     = useState('');
  const [status,   setStatus]   = useState('kickoff');
  const [priority, setPriority] = useState('normal');
  const [addErr,   setAddErr]   = useState('');
  const [adding,   setAdding]   = useState(false);
  const PRIORITY: Record<string, { color: string; bg: string }> = { high: { color: '#fff', bg: PINK }, normal: { color: '#fff', bg: BLUE }, low: { color: DARK, bg: '#f5f5f5' } };

  async function handleAdd(e: React.FormEvent) {
    e.preventDefault();
    if (!title) { setAddErr('Title required'); return; }
    setAdding(true); setAddErr('');
    const r = await api({ action: 'add_request', clientId, title, type, status, priority, project_name: project.name }) as { error?: string };
    if (r.error) { setAddErr(r.error); setAdding(false); return; }
    setTitle(''); setType(''); setStatus('kickoff'); setPriority('normal'); setShowForm(false);
    setAdding(false); onRefresh();
  }

  return (
    <div style={{ padding: 16, background: 'var(--a-surface-2)', borderBottom: '1px solid var(--a-border)' }}>
      <SubSectionHead title="Brain Dumps & Requests" action={<Btn style={{ padding: '3px 8px', fontSize: 11 }} onClick={() => setShowForm(!showForm)}>{showForm ? 'Cancel' : '+ Add'}</Btn>} />
      {showForm && (
        <form onSubmit={handleAdd} style={{ background: '#fff', borderRadius: 8, border: '1px solid var(--a-border)', padding: 14, marginBottom: 10, display: 'flex', flexDirection: 'column', gap: 10 }}>
          <FormGrid>
            <FormRow label="Title *"><input style={INPUT} value={title} onChange={e => setTitle(e.target.value)} placeholder="Logo revision" /></FormRow>
            <FormRow label="Type"><input style={INPUT} value={type} onChange={e => setType(e.target.value)} placeholder="Design, Copy…" /></FormRow>
            <FormRow label="Status"><select style={SELECT} value={status} onChange={e => setStatus(e.target.value)}><option value="kickoff">Kickoff</option><option value="in_progress">In Progress</option><option value="review">Review</option><option value="completed">Completed</option></select></FormRow>
            <FormRow label="Priority"><select style={SELECT} value={priority} onChange={e => setPriority(e.target.value)}><option value="high">High</option><option value="normal">Normal</option><option value="low">Low</option></select></FormRow>
          </FormGrid>
          <div><Btn type="submit" disabled={adding} style={{ padding: '5px 12px', fontSize: 12 }}>{adding ? 'Adding…' : 'Add Request'}</Btn><ErrorMsg msg={addErr} /></div>
        </form>
      )}
      {requests.length === 0 ? (
        <p style={{ fontFamily: F.inter, fontSize: 13, color: '#bfbfbf', margin: '4px 0 0' }}>No requests yet.</p>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          {requests.map(req => {
            const pr = PRIORITY[req.priority] ?? PRIORITY.normal;
            return (
              <div key={req.id} style={{ border: '1px solid var(--a-border)', borderRadius: 8, padding: '10px 14px', background: '#fff' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                  <span style={{ fontFamily: F.inter, fontSize: 11, fontWeight: 700, background: pr.bg, color: pr.color, padding: '2px 8px', borderRadius: 999, textTransform: 'capitalize', flexShrink: 0 }}>{req.priority}</span>
                  <span style={{ fontFamily: F.inter, fontSize: 13, fontWeight: 700, color: DARK, flex: 1 }}>{req.title}</span>
                  {req.type && <span style={{ fontFamily: F.inter, fontSize: 12, color: '#808080' }}>{req.type}</span>}
                  <Badge status={req.status} />
                  {/* Refile a mis-sorted request without having to delete and retype it. */}
                  <select
                    style={{ ...SELECT, width: 'auto', minWidth: 130, padding: '3px 8px', fontSize: 11 }}
                    value=""
                    onChange={async (e) => {
                      const target = e.target.value;
                      if (!target) return;
                      await api({ action: 'assign_request', id: req.id, project_name: target === '__inbox__' ? '' : target });
                      onRefresh();
                    }}
                  >
                    <option value="">Move…</option>
                    <option value="__inbox__">← Back to inbox</option>
                    {projects.filter(p => p.name !== project.name).map(p => (
                      <option key={p.id} value={p.name}>{p.name}</option>
                    ))}
                  </select>
                  <Btn variant="danger" style={{ padding: '3px 8px', fontSize: 11 }} onClick={async () => { if (!confirm('Delete?')) return; await api({ action: 'delete_request', id: req.id }); onRefresh(); }}>Delete</Btn>
                </div>
                {req.description && (
                  <p style={{ fontFamily: F.inter, fontSize: 12, color: '#808080', margin: '6px 0 0', whiteSpace: 'pre-wrap' }}>{req.description}</p>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

// ── Automatic payments on a recurring invoice (104) ────────────────────────────
function AutopayRow({ sub, view, api, onRefresh }: { sub: Subscription; view?: AutopayView; api: (b: Record<string, unknown>) => Promise<Record<string, unknown>>; onRefresh: () => void }) {
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');
  const status = view?.status ?? 'off';
  if (status === 'off' && sub.status !== 'active') return null;

  async function run(action: 'autopay_offer' | 'autopay_stop', ask: string, done: string) {
    if (!confirm(ask)) return;
    setBusy(true); setNote('');
    const r = await api({ action, id: sub.id }) as { error?: string };
    setBusy(false);
    if (r.error) { setNote(r.error); return; }
    setNote(done);
    onRefresh();
  }
  const offer = () => run('autopay_offer', 'Email the client to set up automatic payments? They agree to the amount and add their card themselves. Nothing is charged until they do.', 'Sent.');
  const small = { padding: '4px 10px', fontSize: 11 } as const;
  const text = status === 'active' ? `On · ${view?.card ? `${view.card.brand[0].toUpperCase()}${view.card.brand.slice(1)} ending ${view.card.last4}` : 'card saved'}`
    : status === 'offered' ? (view?.card ? 'Waiting for them to agree to the new amount' : 'Waiting for them to add a card')
    : view?.stopped_by === 'client' ? 'Off · they turned it off' : 'Off · invoices are emailed to them to pay';
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '8px 12px', borderTop: '1px solid var(--a-border)', flexWrap: 'wrap', fontFamily: F.inter, fontSize: 12 }}>
      <span style={{ fontWeight: 700, color: DARK }}>Automatic payment</span>
      <span style={{ color: DARK, background: status === 'active' ? '#0cf574' : status === 'offered' ? '#fd6100' : '#f5f5f5', padding: '2px 8px', borderRadius: 999, fontSize: 11 }}>{text}</span>
      {view?.problem && <span style={{ color: '#e30585' }}>{fmtAmount(view.problem.amount_cents)} for {view.problem.invoice_number} was declined{view.problem.retry_on ? ` · trying again ${fmtDate(view.problem.retry_on)}` : ' · not trying again'}</span>}
      {note && <span role="status" style={{ color: DARK }}>{note}</span>}
      <div style={{ flex: 1 }} />
      {status === 'off' && <Btn variant="ghost" disabled={busy} onClick={offer} style={small}>Offer automatic payment</Btn>}
      {status === 'offered' && <Btn variant="ghost" disabled={busy} onClick={offer} style={small}>Ask again</Btn>}
      {status !== 'off' && <Btn variant="danger" disabled={busy} onClick={() => run('autopay_stop', 'Turn off automatic payments? Nothing more is charged, and the next invoices are emailed to them to pay.', 'Turned off.')} style={small}>{status === 'active' ? 'Turn off' : 'Cancel offer'}</Btn>}
    </div>
  );
}

// ── Recurring Invoices list (subscriptions) ────────────────────────────────────
// Pause stops new invoices until resumed; Stop ends the schedule for good
// (status 'cancelled', kept so past invoices still show ↻ Recurring).
function SubscriptionsList({ data, api, onRefresh }: { data: ClientData; api: (b: Record<string, unknown>) => Promise<Record<string, unknown>>; onRefresh: () => void }) {
  const subs = (data.subscriptions ?? []).filter(s => s.status !== 'cancelled');
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState('');
  if (subs.length === 0) return null;

  async function run(s: Subscription, status: 'active' | 'paused' | 'cancelled') {
    setBusy(s.id); setError('');
    const body: Record<string, unknown> = { action: 'update_subscription', id: s.id, status };
    // Resuming: skip the periods that passed while paused instead of billing them all.
    if (status === 'active') {
      let next = s.next_due_date;
      const today = todayIso();
      for (let i = 0; next < today && i < 600; i++) next = addIntervalClient(next, s.interval_count || 1, s.interval_unit || 'month');
      if (next !== s.next_due_date) body.next_due_date = next;
    }
    const r = await api(body) as { error?: string };
    setBusy(null);
    if (r.error) { setError(r.error); return; }
    onRefresh();
  }
  async function changeAmount(s: Subscription) {
    const typed = window.prompt('New amount from the next invoice on:', (s.amount_cents / 100).toFixed(2));
    if (!typed) return;
    const cents = Math.round(Number(typed.replace(/[$,\s]/g, '')) * 100);
    if (!Number.isFinite(cents) || cents < 50) { setError('Type an amount like 250 or 250.00.'); return; }
    if (cents === s.amount_cents) return;
    setBusy(s.id); setError('');
    const r = await api({ action: 'set_subscription_amount', id: s.id, amount_cents: cents }) as { error?: string; data?: { asked?: boolean } };
    setBusy(null);
    if (r.error) { setError(r.error); return; }
    if (r.data?.asked) alert('That’s more than they agreed to, so they’ve been emailed to agree to the new amount. Until they do, invoices are emailed to them to pay.');
    onRefresh();
  }
  function stop(s: Subscription) {
    if (!confirm(`Stop repeating ${fmtAmount(s.amount_cents)} ${intervalLabel(s.interval_count || 1, s.interval_unit || 'month').toLowerCase()}? No more invoices will be created. Invoices already sent stay as they are.`)) return;
    run(s, 'cancelled');
  }

  return (
    <div style={{ background: '#fff', border: '1px solid var(--a-border)', borderRadius: 10, padding: 16, marginBottom: 16 }}>
      <h3 style={{ fontFamily: F.inter, fontSize: 13, fontWeight: 800, color: DARK, margin: '0 0 10px' }}>Recurring invoices</h3>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
        {subs.map((s) => {
          const isPaused = s.status === 'paused';
          return (
            <div key={s.id} style={{ border: '1px solid var(--a-border)', borderRadius: 8 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '8px 12px', flexWrap: 'wrap' }}>
              <span style={{ fontFamily: F.inter, fontSize: 13, fontWeight: 700, color: DARK }}>{fmtAmount(s.amount_cents)} · {intervalLabel(s.interval_count || 1, s.interval_unit || 'month')}</span>
              <span style={{ fontFamily: F.inter, fontSize: 12, color: '#808080' }}>{s.project_name || '—'}</span>
              {!isPaused && <span style={{ fontFamily: F.inter, fontSize: 11, color: '#808080', background: '#f5f5f5', padding: '2px 8px', borderRadius: 999 }}>Next: {fmtDate(s.next_due_date)}</span>}
              <span style={{ fontFamily: F.inter, fontSize: 11, fontWeight: 700, color: isPaused ? '#808080' : '#141414', background: isPaused ? '#f5f5f5' : '#ffffff', padding: '2px 8px', borderRadius: 999 }}>{isPaused ? 'Paused' : 'Active'}</span>
              <div style={{ flex: 1 }} />
              <Btn variant="ghost" disabled={busy === s.id} onClick={() => changeAmount(s)} style={{ padding: '4px 10px', fontSize: 11 }}>Change amount</Btn>
              <Btn variant="ghost" disabled={busy === s.id} onClick={() => run(s, isPaused ? 'active' : 'paused')} style={{ padding: '4px 10px', fontSize: 11 }}>{isPaused ? 'Resume' : 'Pause'}</Btn>
              <Btn variant="danger" disabled={busy === s.id} onClick={() => stop(s)} style={{ padding: '4px 10px', fontSize: 11 }}>Stop repeating</Btn>
            </div>
            <AutopayRow sub={s} view={(data.autopay ?? []).find((a) => a.subscription_id === s.id)} api={api} onRefresh={onRefresh} />
            </div>
          );
        })}
      </div>
      <ErrorMsg msg={error} />
    </div>
  );
}

// ── Onboarding Tab ─────────────────────────────────────────────────────────────
function OnboardingTab({ clientId, data, api, onRefresh }: { clientId: string; data: ClientData; api: (b: Record<string, unknown>) => Promise<Record<string, unknown>>; onRefresh: () => void }) {
  const [stepNum, setStepNum] = useState(data.onboarding.length + 1);
  const [title, setTitle] = useState('');
  const [desc, setDesc] = useState('');
  const [actLabel, setActLabel] = useState('');
  const [actHref, setActHref] = useState('');
  const [addErr, setAddErr] = useState('');
  const [adding, setAdding] = useState(false);
  const [showForm, setShowForm] = useState(false);
  const done = data.onboarding.filter((s) => s.completed).length;
  const { remind, dialog } = usePortalReminder(api, onRefresh);
  const onboardingReminded = lastRemindedLabel(data.reminders, 'onboarding', null);

  async function handleAdd(e: React.FormEvent) {
    e.preventDefault();
    if (!title) { setAddErr('Title required'); return; }
    setAdding(true); setAddErr('');
    const r = await api({ action: 'add_onboarding_step', clientId, step_number: stepNum, title, description: desc, action_label: actHref ? (actLabel.trim() || `Open ${PORTAL_PAGES.find(([h]) => h === actHref)?.[1] ?? 'it'}`) : '', action_href: actHref }) as { error?: string };
    if (r.error) { setAddErr(r.error); setAdding(false); return; }
    setStepNum((n) => n + 1); setTitle(''); setDesc(''); setActLabel(''); setActHref(''); setShowForm(false);
    setAdding(false); onRefresh();
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 0 }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 16, flexWrap: 'wrap', gap: 12 }}>
        <div>
          <h3 style={{ fontFamily: F.inter, fontSize: 13, fontWeight: 800, color: DARK, margin: '0 0 4px' }}>Onboarding</h3>
          {data.onboarding.length > 0 && (
            <div style={{ fontFamily: F.inter, fontSize: 12, color: '#808080' }}>{done} of {data.onboarding.length} completed{done < data.onboarding.length && onboardingReminded ? ` · ${onboardingReminded}` : ''}</div>
          )}
        </div>
        <div style={{ display: 'flex', gap: 8 }}>
          {done < data.onboarding.length && (
            <Btn variant="ghost" onClick={() => remind({ kind: 'onboarding', clientId }, 'Remind about onboarding')}>Remind</Btn>
          )}
          <Btn onClick={() => setShowForm(!showForm)}>{showForm ? 'Cancel' : '+ Add Step'}</Btn>
        </div>
      </div>
      {dialog}

      {data.onboarding.length > 0 && (
        <div style={{ background: '#f0f0f0', borderRadius: 999, height: 6, marginBottom: 20 }}>
          <div style={{ height: 6, borderRadius: 999, background: GREEN, width: `${data.onboarding.length ? (done / data.onboarding.length) * 100 : 0}%`, transition: 'width .4s' }} />
        </div>
      )}

      {showForm && (
        <div style={{ background: 'var(--a-surface-2)', borderRadius: 10, border: '1px solid var(--a-border)', padding: 20, marginBottom: 20 }}>
          <form onSubmit={handleAdd} style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
            <FormGrid>
              <FormRow label="Step # *"><input style={INPUT} type="number" min={1} value={stepNum} onChange={(e) => setStepNum(Number(e.target.value))} /></FormRow>
              <FormRow label="Title *"><input style={INPUT} value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Sign Contract" /></FormRow>
            </FormGrid>
            <FormRow label="Description"><input style={INPUT} value={desc} onChange={(e) => setDesc(e.target.value)} placeholder="Please review and sign…" /></FormRow>
            <FormGrid>
              <FormRow label="Action Label"><input style={INPUT} value={actLabel} onChange={(e) => setActLabel(e.target.value)} placeholder="Sign Now" /></FormRow>
              <FormRow label="Button opens">
                <select style={INPUT} value={actHref} onChange={(e) => setActHref(e.target.value)}>
                  <option value="">No button</option>
                  {PORTAL_PAGES.map(([href, label]) => <option key={href} value={href}>{label}</option>)}
                </select>
              </FormRow>
            </FormGrid>
            <div><Btn type="submit" disabled={adding}>{adding ? 'Adding…' : 'Add Step'}</Btn><ErrorMsg msg={addErr} /></div>
          </form>
        </div>
      )}

      {data.onboarding.length === 0 ? (
        <p style={{ fontFamily: F.inter, fontSize: 14, color: '#bfbfbf' }}>No steps yet.</p>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          {data.onboarding.map((step) => (
            <div key={step.id} style={{ border: '1px solid var(--a-border)', borderRadius: 8, padding: '14px 16px', display: 'flex', alignItems: 'flex-start', gap: 12 }}>
              <input type="checkbox" checked={step.completed} onChange={() => { api({ action: 'toggle_onboarding', id: step.id, completed: !step.completed }); onRefresh(); }}
                style={{ marginTop: 3, width: 16, height: 16, cursor: 'pointer', accentColor: GREEN }} />
              <div style={{ flex: 1 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <span style={{ fontFamily: F.inter, fontSize: 11, fontWeight: 700, color: '#bfbfbf' }}>STEP {step.step_number}</span>
                  <span style={{ fontFamily: F.inter, fontSize: 14, fontWeight: 700, color: step.completed ? '#bfbfbf' : DARK, textDecoration: step.completed ? 'line-through' : 'none' }}>{step.title}</span>
                  {step.completed && <span style={{ fontFamily: F.inter, fontSize: 11, fontWeight: 700, color: '#141414', background: '#ffffff', padding: '2px 8px', borderRadius: 999 }}>Done</span>}
                </div>
                {step.description && <p style={{ fontFamily: F.inter, fontSize: 13, color: '#808080', margin: '4px 0 0' }}>{step.description}</p>}
                {step.action_label && <span style={{ fontFamily: F.inter, fontSize: 12, color: BLUE, marginTop: 4, display: 'inline-block' }}>{step.action_label} → {step.action_href}</span>}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

// ── Settings Tab ───────────────────────────────────────────────────────────────
const DEMO_EMAIL = 'lauren@thrivecreativestudios.org';

/** Delete the client, and (demo account only) wipe the demo data. */
function ClientDangerZone({ api, clientId, clientName, clientEmail, onRefresh, onDeleted }: {
  api: (b: Record<string, unknown>) => Promise<Record<string, unknown>>;
  clientId: string;
  clientName: string;
  clientEmail: string | null;
  onRefresh: () => Promise<void>;
  onDeleted: () => void;
}) {
  const [demoConfirm, setDemoConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');

  async function removeDemo() {
    setBusy(true); setError(''); setSuccess('');
    const r = await api({ action: 'remove_demo_data', clientId }) as { ok?: boolean; error?: string };
    setBusy(false);
    if (r.error) { setError(r.error); return; }
    setSuccess('Demo data removed. The portal is now clean.');
    setDemoConfirm(false);
    await onRefresh();
  }

  async function deleteClient() {
    if (!confirm(`Delete ${clientName}'s portal login and all their portal data (projects, invoices, files, requests)? Their CRM contact stays.`)) return;
    setBusy(true);
    const r = await api({ action: 'delete_client', clientId }) as { error?: string };
    setBusy(false);
    if (r.error) { setError(r.error); return; }
    onDeleted();
  }

  return (
    <section className={w.card} style={{ padding: '16px 22px' }}>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'center' }}>
        <p className={w.muted} style={{ margin: 0, flex: '1 1 240px', fontSize: 13 }}>
          Deleting removes their portal login and portal data. Their contact, deals and history in the CRM stay.
        </p>
        {clientEmail === DEMO_EMAIL && !demoConfirm && <Btn variant="ghost" onClick={() => setDemoConfirm(true)}>Remove demo data</Btn>}
        <Btn variant="danger" disabled={busy} onClick={deleteClient}>Delete client</Btn>
      </div>
      {demoConfirm && (
        <div style={{ marginTop: 12, background: 'var(--a-accent-soft)', borderRadius: 10, padding: '14px 16px', display: 'grid', gap: 10 }}>
          <p style={{ fontSize: 13, fontWeight: 700, color: 'var(--a-accent-hover)', margin: 0 }}>
            Wipe every project, invoice, request, file, milestone, onboarding step and activity on the demo account? The account itself is kept.
          </p>
          <div style={{ display: 'flex', gap: 8 }}>
            <Btn variant="danger" disabled={busy} onClick={removeDemo}>{busy ? 'Removing…' : 'Yes, remove it all'}</Btn>
            <Btn variant="ghost" onClick={() => setDemoConfirm(false)}>Cancel</Btn>
          </div>
        </div>
      )}
      <ErrorMsg msg={error} />
      <SuccessMsg msg={success} />
    </section>
  );
}

/** Onboarding walkthrough on/off: the step-by-step welcome they see when they next open the portal. */
function WelcomeSwitch({ on, doneAt, onChange }: { on: boolean; doneAt: string | null; onChange: (on: boolean) => void }) {
  return (
    <div style={{ display: 'flex', gap: 12, alignItems: 'center', justifyContent: 'space-between', padding: '12px 14px', borderRadius: 14, background: '#f5f5f5' }}>
      <span style={{ fontFamily: F.inter, fontSize: 13, color: DARK }}>
        <strong id="welcome-switch-label">Onboarding walkthrough</strong>
        <span style={{ display: 'block', fontSize: 12, color: '#808080', marginTop: 2 }}>
          {on
            ? 'On: they see the step-by-step welcome next time they open the portal.'
            : `Off: they go straight to their dashboard.${doneAt ? ` They finished it ${fmtDate(doneAt)}.` : ''}`}
        </span>
      </span>
      <button
        type="button"
        role="switch"
        aria-checked={on}
        aria-labelledby="welcome-switch-label"
        onClick={() => onChange(!on)}
        style={{ flex: 'none', position: 'relative', width: 46, height: 28, padding: 0, border: 0, borderRadius: 999, background: on ? PINK : '#d4d4d4', cursor: 'pointer', transition: 'background .15s' }}
      >
        <span aria-hidden="true" style={{ position: 'absolute', top: 3, left: on ? 21 : 3, width: 22, height: 22, borderRadius: 999, background: '#fff', boxShadow: '0 1px 3px rgba(0,0,0,.25)', transition: 'left .15s' }} />
      </button>
    </div>
  );
}
