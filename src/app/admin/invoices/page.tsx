'use client';

// Invoices and estimates from a typed list: one item per line, parsed by
// src/lib/lineItems.ts. Estimates are saved here (migration 039); an invoice
// goes into the client's portal through the add_invoice action, so the portal,
// Stripe, reminders and the CRM deal all work as they do for any invoice.
// "Add from price list" inserts catalog items as typed lines (migration 047);
// "Totals only" makes the client's PDF show category subtotals.
//
// Two views: the list (stats, estimates, invoices) and the editor (four steps,
// a live paper preview, and a bar pinned to the bottom with the total and the
// main action). On phones the preview opens as a sheet.

import { useCrm } from '../crm/CrmContext';
import { Fragment, useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import p from '../proposals/proposals.module.css';
import w from '../crm/workspace.module.css';
import s from './billing.module.css';
import { apiGet, apiSend, formatDate } from '../proposals/adminApi';
import { Toast, useToast } from '../proposals/Toast';
import { estimateTotal, invoiceLines, lineAmount, tierLabel, NONPROFIT_LINE, withNonprofit, repriceForPartner, standardNote, depositPercentFromTerms, hasRange, rangeLines, rangeText, rangeTotals, setPhaseTimelineInText, addToGroupInText, amountText, categoryTotals, formatLineMoney, groupedText, hasChoices, isMonthly, isPhased, lineBlocks, lineItemsToText, lineText, parseLineItems, phaseLines, phaseTermsNote, phasesOf, selectLines, setPhaseInText, setPhaseTermsInText, setTierInText, matrixCellText, splitTotals, tierColor, tierMatrix, tierSections, tierTotal, tiersOf, totalCents, type LineBlock, type LineItem, type LineSelection } from '@/lib/lineItems';
import { DEFAULT_PARTNER_RATES, isSocialLine, mixTotal, mixWarning, monthsBetween, monthRange, socialLines, totalPosts, type PartnerRates, type SocialConfig } from '@/lib/partnerSocial';
import type { Estimate, EstimateStatus } from '@/lib/estimates';
import { isScopeWork, needsWorkDescription, scopeWorkProblem } from '@/lib/scopeWork';
import { estimateTermsLine, PHASES_NOTE, TIERS_NOTE } from '@/lib/invoicePDF';
import { googleVoiceUrl } from '@/lib/googleVoice';
import { evenPlan, MAX_PAYMENTS, offersPayOverTime, planOf, planProblem, whenText, type PlanPayment } from '@/lib/paymentPlan';
import { itemForLine, insertUnderHeading, itemLine, missingRequired, priceLabel, suggestionsFor, type Catalog, type PriceItem } from '@/lib/priceCatalog';
import { PriceListDrawer, type Pick } from './PriceListDrawer';
import { coveredCare, isBasicCare, isRetainer, onPlatform, platformOf } from '@/lib/carePlans';
import { choiceTotal } from '@/lib/estimateChoice';
import { EMAIL_SETUP_NOTE, emailSetupConflict, isEmailSetup } from '@/lib/emailSetup';
import SendLater, { laterAt, scheduledFor } from '../SendLater';
import { formatWhen } from '@/lib/scheduleTime';
import { chosenProposalLines, proposalInvoiceText, type InvoicePart, type ProposalLine } from '@/lib/proposalBilling';
import { dueNow, partWord, remainingCents } from '@/lib/invoiceDeposit';

type Mode = 'estimate' | 'invoice';

interface PortalClient { id: string; full_name: string; company_name: string; billing_address?: string | null }
interface Contact { id: string; name: string; company: string | null; email: string | null; portal_client_id: string | null; billing_address?: string | null; tags?: string[] | null; is_nonprofit?: boolean | null; nonprofit_verified?: boolean | null }
interface InvoiceRow {
  id: string; client_id: string; invoice_number: string; project_name: string; amount_cents: number;
  invoice_date: string; due_date: string; status: string; line_items?: LineItem[] | null; notes?: string | null;
  totals_only?: boolean | null;
  deposit_cents?: number | null; deposit_due_date?: string | null; deposit_paid_at?: string | null; balance_open?: boolean | null;
  /** Accepted or declined by the client in the portal (migration 058). */
  accepted_at?: string | null; declined_at?: string | null; decline_reason?: string | null;
  /** Waiting on the client's contract (078): Pay is locked until they sign. */
  contract_hold_id?: string | null;
}
interface ProjectRow { id: string; client_id: string; name: string; status: string; archived?: boolean | null }
interface DealRow { id: string; contact_id: string; title: string; stage: string }
type Scheduled = { id: string; kind: 'proposal' | 'estimate' | 'invoice'; target_id: string | null; label: string; send_at: string; status: string; error: string | null; client_id?: string | null; invoice_number?: string | null; amount_cents?: number | null; project_name?: string | null };
interface BillingData { ready: boolean; estimates: Estimate[]; invoices: InvoiceRow[]; clients: PortalClient[]; contacts: Contact[]; projects?: ProjectRow[]; deals?: DealRow[]; proposalLinks?: { id: string; title: string; estimate_id: string; deposit_percent?: number | null }[] }

interface Draft {
  mode: Mode;
  /** "p:<portal client id>", "c:<crm contact id>" or "" for a typed name. */
  client: string;
  clientName: string;
  title: string;
  number: string;
  issueDate: string;
  dueDate: string;
  text: string;
  /** An estimate's deposit to start, as a percent ('' = invoiced in full; migration 064). */
  estDeposit?: string;
  /** Pay over time (migration 069): the estimate's plan, or null. */
  estPlan?: PlanPayment[] | null;
  /** Pay over time on request (migration 082): they choose Pay now or Pay over time when they accept. */
  estOfferPlan?: boolean;
  notes: string;
  /** The client's PDF shows category subtotals, not each line. */
  totalsOnly: boolean;
  /** Invoices: ask for a deposit first; the rest waits until Lauren opens it. */
  depositOn?: boolean;
  depositMode?: 'percent' | 'amount';
  depositValue?: string;
  depositDue?: string;
  /** Subcontractor pricing (079): partner prices on, the "Standard · Partner" note shown, and the partner social settings. */
  partnerPricing?: boolean;
  showStandard?: boolean;
  social?: SocialConfig[];
  /** Nonprofit discount (080): on/off, this estimate's % ('' = the default), and which discount wins when both are on. */
  nonprofitOn?: boolean;
  nonprofitPercent?: string;
  discountChoice?: 'partner' | 'nonprofit' | null;
}

/** The note subcontractor pricing adds (editable). */
const PARTNER_NOTE = 'Partner pricing. Ad spend and printing are billed separately. Payment is due per invoice regardless of end-client payment.';
/** The note the nonprofit discount adds (editable). */
const NONPROFIT_NOTE = 'Nonprofit pricing applied for verified 501(c)(3) organizations.';
const addNote = (notes: string, note: string) => (notes.includes(note) ? notes : [note, notes.trim()].filter(Boolean).join('\n\n'));
const dropNote = (notes: string, note: string) => notes.replace(note, '').replace(/^\s+/, '');

/**
 * The lines with the discounts applied (079 / 080). Subcontractor pricing puts
 * price list lines at their partner prices; the nonprofit discount adds its
 * line. They don't stack: with both on, the lower total wins unless one was
 * chosen, and both totals come back for the warning.
 */
function withDiscounts(items: LineItem[], d: { partnerPricing?: boolean; nonprofitOn?: boolean; discountChoice?: 'partner' | 'nonprofit' | null }, percent: number) {
  const base = items.filter((it) => !NONPROFIT_LINE.test(it.name));
  if (d.partnerPricing && d.nonprofitOn) {
    const partner = repriceForPartner(base, true).items;
    const nonprofit = withNonprofit(repriceForPartner(base, false).items, percent);
    const tP = totalCents(partner); const tN = totalCents(nonprofit);
    const pick = d.discountChoice ?? (tN < tP ? 'nonprofit' : 'partner');
    return { items: pick === 'partner' ? partner : nonprofit, conflict: { partner: tP, nonprofit: tN, pick, chosen: !!d.discountChoice } };
  }
  if (d.partnerPricing) return { items: repriceForPartner(base, true).items, conflict: null };
  if (d.nonprofitOn) return { items: withNonprofit(repriceForPartner(base, false).items, percent), conflict: null };
  return { items: repriceForPartner(base, false).items, conflict: null };
}

/** A client tagged as a subcontract partner gets subcontractor pricing by default. */
const isPartnerTag = (t: string) => /subcontract\s*partner|agency\s*partner/i.test(t);

const DRAFT_KEY = 'thrive-billing-draft';

const EXAMPLE = `# Website
Homepage design | Custom layout for phone and desktop | $600
Inner pages | Services, About, Contact | 6h @ $100
Hosting setup | Included

# Branding
Logo refresh - two concepts $350
  - Three rounds of revisions
Returning client discount | -$100`;

const STATUS_STYLE: Record<EstimateStatus, { cls: string; label: string }> = {
  draft:    { cls: s.stDraft,    label: 'Draft' },
  sent:     { cls: s.stSent,     label: 'Sent' },
  accepted: { cls: s.stAccepted, label: 'Accepted' },
  declined: { cls: s.stDeclined, label: 'Declined' },
  invoiced: { cls: s.stInvoiced, label: 'Invoiced' },
};

/** Today in Dallas, YYYY-MM-DD. */
function today(): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Chicago' }).format(new Date());
}

function addDays(date: string, days: number): string {
  const d = new Date(`${date}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

function blankDraft(mode: Mode = 'estimate'): Draft {
  const t = today();
  return { mode, client: '', clientName: '', title: '', number: '', issueDate: t, dueDate: addDays(t, mode === 'invoice' ? 14 : 30), text: '', notes: '', totalsOnly: true,
    depositOn: false, depositMode: 'percent', depositValue: '50', depositDue: t };
}

function storedDraft(): Draft {
  if (typeof window === 'undefined') return blankDraft();
  try {
    const saved = JSON.parse(localStorage.getItem(DRAFT_KEY) ?? 'null') as Draft | null;
    return saved ? { ...blankDraft(saved.mode), ...saved } : blankDraft();
  } catch {
    return blankDraft();
  }
}

const clientLabel = (c: PortalClient) => c.company_name || c.full_name || 'Unnamed client';
const contactLabel = (c: Contact) => [c.name, c.company].filter(Boolean).join(' · ') || c.email || 'Unnamed contact';

/** Paid, overdue, due — or for a deposit invoice, which part is due (or on hold). */
function invoiceState(inv: InvoiceRow): { cls: string; label: string } {
  const due = dueNow(inv);
  if (due.kind === 'paid') return { cls: s.stAccepted, label: 'Paid' };
  if (due.kind === 'held') return { cls: s.stDraft, label: 'Balance on hold' };
  if (due.kind === 'declined') return { cls: s.stDeclined, label: 'Declined by client' };
  if (inv.contract_hold_id) return { cls: s.stDraft, label: 'Waiting on contract' };
  const late = inv.status === 'overdue' || (!!due.dueDate && due.dueDate < today());
  const word = partWord(due);
  const what = word ? `${word[0].toUpperCase()}${word.slice(1)}` : '';
  if (late) return { cls: s.stDeclined, label: what ? `${what} overdue` : 'Overdue' };
  return { cls: s.stSent, label: what ? `${what} due` : 'Due' };
}

/** "deposit $500 due Nov 16", "deposit paid · $1,500 on hold", "due Nov 23"… */
function invoiceMeta(inv: InvoiceRow): string {
  if (inv.status === 'paid') return `issued ${formatDate(inv.invoice_date)}`;
  const due = dueNow(inv);
  if (due.kind === 'pay' && due.of) return `payment ${due.index! + 1} of ${due.of}: ${formatLineMoney(due.cents)} due ${formatDate(due.dueDate ?? inv.due_date)}`;
  if (due.kind === 'pay' && due.part === 'deposit') return `${formatLineMoney(due.cents)} deposit due ${formatDate(due.dueDate ?? inv.due_date)}`;
  if (due.kind === 'held') return `deposit paid · ${formatLineMoney(due.cents)} on hold`;
  if (due.kind === 'pay' && due.part === 'balance') return `deposit paid · ${formatLineMoney(due.cents)} due ${formatDate(due.dueDate ?? inv.due_date)}`;
  return `due ${formatDate(inv.due_date)}`;
}

export default function InvoiceBuilder() {
  const router = useRouter();
  const [data, setData] = useState<BillingData | null>(null);
  const { openContact } = useCrm();
  const [failed, setFailed] = useState('');
  const [view, setView] = useState<'list' | 'edit'>('list');
  const [tab, setTab] = useState<'estimates' | 'invoices'>(() =>
    typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('tab') === 'invoices' ? 'invoices' : 'estimates');
  const [query, setQuery] = useState('');
  const [draft, setDraft] = useState<Draft>(storedDraft);
  // The saved estimate being edited, and the estimate an invoice came from.
  const [editingId, setEditingId] = useState<string | null>(null);
  const [fromEstimateId, setFromEstimateId] = useState<string | null>(null);
  // The deal of the estimate an invoice came from, so the invoice joins it too.
  const [fromDealId, setFromDealId] = useState<string | null>(null);
  // The draft as last saved/opened, so leaving with changes can ask first.
  const [snapshot, setSnapshot] = useState('');
  const [busy, setBusy] = useState(false);
  const [tipsOpen, setTipsOpen] = useState(false);
  // Typing is tucked away: a small custom-item form, and the whole list as text.
  const [customOpen, setCustomOpen] = useState(false);
  const [textOpen, setTextOpen] = useState(false);
  const [custom, setCustom] = useState({ name: '', description: '', price: '', monthly: false });
  const [customError, setCustomError] = useState('');
  // The Project dropdown's "Something else…": type a name instead.
  const [projectOther, setProjectOther] = useState(false);
  // "Open balance" on a held deposit invoice: which row, and the balance's due date.
  const [opening, setOpening] = useState<{ id: string; due: string } | null>(null);
  // "Send" on an estimate: the email dialog.
  const [sending, setSending] = useState<{ est: Estimate; email: string; note: string; loading: boolean; when: string | null; mode?: 'email' | 'text'; phone?: string; message?: string; partner?: boolean } | null>(null);
  // Scheduled sends (migration 053): estimates waiting to go, invoices not created yet.
  const [scheduled, setScheduled] = useState<Scheduled[]>([]);
  // The invoice builder's "Send later" time; null = send now.
  const [invoiceWhen, setInvoiceWhen] = useState<string | null>(null);
  const [previewOpen, setPreviewOpen] = useState(false);
  // The portal client this was opened from (a project's "+ Invoice" / "+ Estimate").
  const [returnClient, setReturnClient] = useState<string | null>(null);
  const { toast, show } = useToast();
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  const [drawer, setDrawer] = useState(false);
  /** Tiers named in the bar but not given any items yet (migration 061). */
  const [newTiers, setNewTiers] = useState<string[]>([]);
  /** List · Tiers · Phases, while no line is in a tier or phase yet (after that the lines decide). */
  const [chosenMode, setChosenMode] = useState<PriceMode>('list');
  /** Where "+ From price list" / "+ Custom item" adds: a tier or phase card (null = the plain list). */
  const [target, setTarget] = useState<Group | null>(null);
  const [groupDraft, setGroupDraft] = useState({ name: '', terms: '' });
  /** Phases named in the bar but not given any items yet (migration 062). */
  const [newPhases, setNewPhases] = useState<{ name: string; terms: string; timeline?: string }[]>([]);
  /** A new estimate made from a phased one's phases: saving links it back there and files it under that deal. */
  const [fromPhases, setFromPhases] = useState<{ estimate_id: string; estimate_number: string; phases: string[]; crm_deal_id: string | null } | null>(null);

  const [partnerRates, setPartnerRates] = useState<PartnerRates>(DEFAULT_PARTNER_RATES);
  /** The nonprofit discount's default % (080, Price list → Nonprofit discount). */
  const [npDefault, setNpDefault] = useState(15);
  /** The "Partner – Social media management" form: which option it's for, or null when closed. */
  const [socialFor, setSocialFor] = useState<{ tier: string | null } | null>(null);
  useEffect(() => {
    apiGet<Catalog & { ready: boolean; partner_rates?: PartnerRates; nonprofit_percent?: number }>('/api/price-list')
      .then((c) => { if (c.partner_rates) setPartnerRates(c.partner_rates); if (c.nonprofit_percent) setNpDefault(c.nonprofit_percent); if (c.ready) setCatalog(c); })
      .catch(() => { /* the builder works without the catalog */ });
  }, []);

  const loadScheduled = useCallback(() => {
    apiGet<{ sends: Scheduled[] }>('/api/scheduled-sends').then((r) => setScheduled(r.sends)).catch(() => setScheduled([]));
  }, []);

  const load = useCallback(async () => {
    loadScheduled();
    try {
      setData(await apiGet<BillingData>('/api/estimates'));
    } catch (e) {
      setFailed(e instanceof Error ? e.message : 'Could not load');
    }
  }, [loadScheduled]);

  useEffect(() => {
    let cancelled = false;
    loadScheduled();
    apiGet<BillingData>('/api/estimates')
      .then((d) => {
        if (cancelled) return;
        setData(d);
        // ?mode=invoice|estimate&client=<portal client id>&project=<name>, from a client's project.
        const params = new URLSearchParams(window.location.search);
        // ?estimate=<id>, from the estimate on a deal in a contact's panel.
        const estimateId = params.get('estimate');
        const linked = estimateId ? d.estimates.find((e) => e.id === estimateId) : undefined;
        if (linked) {
          window.history.replaceState(null, '', window.location.pathname);
          const next: Draft = {
            ...blankDraft('estimate'), client: linked.portal_client_id ? `p:${linked.portal_client_id}` : linked.crm_contact_id ? `c:${linked.crm_contact_id}` : '',
            clientName: linked.client_name, title: linked.title, number: linked.estimate_number, issueDate: linked.issue_date,
            dueDate: linked.valid_until ?? '', text: lineItemsToText(linked.line_items), notes: linked.notes ?? '', totalsOnly: linked.totals_only ?? false,
            estDeposit: linked.deposit_percent ? String(Number(linked.deposit_percent)) : '',
            partnerPricing: !!linked.partner_pricing, showStandard: linked.partner_show_standard !== false, social: linked.partner_social ?? [],
            nonprofitOn: !!linked.nonprofit_discount, nonprofitPercent: linked.nonprofit_percent ? String(Number(linked.nonprofit_percent)) : '', discountChoice: linked.discount_choice ?? null,
          };
          setEditingId(linked.id);
          setDraft(next);
          setSnapshot(JSON.stringify(next));
          setView('edit');
          return;
        }
        // ?proposal=<id>&part=full|deposit|balance, from a signed proposal.
        const proposalId = params.get('proposal');
        if (proposalId) {
          window.history.replaceState(null, '', window.location.pathname);
          const part = (['full', 'deposit', 'balance'].includes(params.get('part') ?? '') ? params.get('part') : 'full') as InvoicePart;
          apiGet<{ proposal: { title: string; deposit_percent: number }; lineItems: ProposalLine[]; client: { name: string; company: string | null; portal_client_id: string | null } | null; estimate?: { selection?: { tier: string | null; optional: number[] } | null } | null }>(`/api/proposals/${proposalId}`)
            .then((pr) => {
              if (cancelled) return;
              const current = storedDraft();
              if (current.text.trim() && !window.confirm('Start an invoice from this proposal? The draft you had open will be replaced.')) return;
              const portalClient = pr.client?.portal_client_id ? d.clients.find((c) => c.id === pr.client!.portal_client_id) : undefined;
              const key = portalClient ? `p:${portalClient.id}` : '';
              setEditingId(null);
              setFromEstimateId(null);
              setDraft({
                ...blankDraft('invoice'), client: key,
                clientName: portalClient ? clientLabel(portalClient) : (pr.client?.company || pr.client?.name || ''),
                title: pr.proposal.title, text: proposalInvoiceText(part, pr.proposal, chosenProposalLines(pr.lineItems, pr.estimate?.selection)), totalsOnly: part === 'full',
                // The whole proposal on one invoice, with its deposit first.
                ...(part === 'full' && pr.proposal.deposit_percent > 0 && pr.proposal.deposit_percent < 100
                  ? { depositOn: true, depositMode: 'percent' as const, depositValue: String(pr.proposal.deposit_percent) }
                  : {}),
              });
              setView('edit');
              if (portalClient) {
                apiSend<{ invoice_number: string }>('/api/admin', 'POST', { action: 'next_invoice_number', clientId: portalClient.id })
                  .then((r) => setDraft((dr) => (dr.client === key && !dr.number ? { ...dr, number: r.invoice_number } : dr)))
                  .catch(() => { /* the number can be typed */ });
              }
            })
            .catch((e) => setFailed(e instanceof Error ? e.message : 'Could not load the proposal'));
          return;
        }
        const portal = params.get('client');
        const client = portal ? d.clients.find((c) => c.id === portal) : undefined;
        // ?contact=<id>: an estimate for someone with no portal login yet.
        const person = !client && params.get('mode') === 'estimate' ? d.contacts.find((c) => c.id === params.get('contact')) : undefined;
        if (person) {
          const title = (params.get('project') ?? '').slice(0, 200);
          const key = person.portal_client_id ? `p:${person.portal_client_id}` : `c:${person.id}`;
          const current = storedDraft();
          const same = current.client === key && current.title === title && current.mode === 'estimate';
          if (!same && current.text.trim() && !window.confirm(`Start a new estimate for ${contactLabel(person)}? The draft you had open will be replaced.`)) return;
          if (!same) {
            setEditingId(null);
            setFromEstimateId(null);
            setDraft({ ...blankDraft('estimate'), client: key, clientName: person.company || person.name || contactLabel(person), title });
          }
          setView('edit');
          window.history.replaceState(null, '', window.location.pathname);
          return;
        }
        if (!client) return;
        setReturnClient(client.id);
        setView('edit');
        const mode: Mode = params.get('mode') === 'estimate' ? 'estimate' : 'invoice';
        const project = (params.get('project') ?? '').slice(0, 200);
        const key = `p:${client.id}`;
        const current = storedDraft();
        const sameJob = current.client === key && current.title === project && current.mode === mode;
        if (!sameJob && current.text.trim() && !window.confirm(`Start a new ${mode} for ${clientLabel(client)}? The draft you had open will be replaced.`)) return;
        if (!sameJob) {
          setEditingId(null);
          setFromEstimateId(null);
          setDraft({ ...blankDraft(mode), client: key, clientName: clientLabel(client), title: project });
        }
        if (mode === 'invoice' && !(sameJob && current.number)) {
          apiSend<{ invoice_number: string }>('/api/admin', 'POST', { action: 'next_invoice_number', clientId: client.id })
            .then((r) => setDraft((dr) => (dr.client === key && !dr.number ? { ...dr, number: r.invoice_number } : dr)))
            .catch(() => { /* the number can be typed */ });
        }
        window.history.replaceState(null, '', window.location.pathname);
      })
      .catch((e) => { if (!cancelled) setFailed(e instanceof Error ? e.message : 'Could not load'); });
    return () => { cancelled = true; };
  }, [loadScheduled]);

  // Keep the list typed so far if the tab closes.
  useEffect(() => {
    if (!editingId) localStorage.setItem(DRAFT_KEY, JSON.stringify(draft));
  }, [draft, editingId]);

  if (!data) {
    return <div className={w.page}><p className={w.muted}>{failed || 'Loading…'}</p></div>;
  }

  const parsedLines = parseLineItems(draft.text);
  // An invoice bills everything on it: "optional" only means something on an estimate (migration 061).
  // …and phases (migration 062) only on an estimate: an invoice is one bill.
  const items: LineItem[] = draft.mode === 'invoice' ? parsedLines.items.map(({ optional: _o, phase: _p, phase_terms: _t, phase_timeline: _l, ...it }) => { void _o; void _p; void _t; void _l; return it; }) : parsedLines.items;
  // Out-of-scope work always says what the work is, on paper (src/lib/scopeWork.ts).
  const problems = [
    ...parsedLines.problems,
    ...lineBlocks(draft.text).flatMap((b) => {
      const message = b.item ? scopeWorkProblem(b.item) : null;
      return message ? [{ line: b.start + 1, message }] : [];
    }),
  ];
  // An estimate's total is the project's: monthly services are beside it (103). An invoice bills every line.
  const total = draft.mode === 'invoice' ? totalCents(items) : estimateTotal(items);
  const split = splitTotals(items);
  const depositCents = isDepositOn(draft) ? depositFor(draft, total) : 0;
  const depositProblem = isDepositOn(draft) && (depositCents <= 0 || depositCents >= total)
    ? 'The deposit must be more than $0 and less than the total' : '';
  const set = <K extends keyof Draft>(key: K, value: Draft[K]) => setDraft((d) => ({ ...d, [key]: value }));
  const isInvoice = draft.mode === 'invoice';
  const dirty = editingId ? JSON.stringify(draft) !== snapshot : false;
  const hasDraft = !editingId && (draft.text.trim() !== '' || draft.clientName.trim() !== '');

  /** The portal login behind the chosen client, if any: needed to invoice in the portal. */
  function portalIdOf(client: string): string | null {
    if (client.startsWith('p:')) return client.slice(2);
    if (client.startsWith('c:')) return data!.contacts.find((c) => c.id === client.slice(2))?.portal_client_id ?? null;
    return null;
  }
  const portalId = portalIdOf(draft.client);

  async function fillInvoiceNumber(client: string) {
    const id = portalIdOf(client);
    if (!id) return;
    try {
      const r = await apiSend<{ invoice_number: string }>('/api/admin', 'POST', { action: 'next_invoice_number', clientId: id });
      setDraft((d) => (d.client === client ? { ...d, number: r.invoice_number } : d));
    } catch { /* the number can be typed */ }
  }

  /** The chosen client's portal projects, active ones first. */
  function projectsOf(client: string): ProjectRow[] {
    const id = portalIdOf(client);
    if (!id) return [];
    return (data!.projects ?? []).filter((pr) => pr.client_id === id && pr.name.trim())
      .sort((x, y) => Number(!!x.archived) - Number(!!y.archived));
  }

  /** Their open deals with no project of the same name (portal client or CRM contact). */
  function dealsOf(client: string): DealRow[] {
    const contactId = client.startsWith('c:') ? client.slice(2)
      : client.startsWith('p:') ? data!.contacts.find((c) => c.portal_client_id === client.slice(2))?.id : undefined;
    if (!contactId) return [];
    const names = new Set(projectsOf(client).map((pr) => pr.name.trim().toLowerCase()));
    return (data!.deals ?? []).filter((d) => d.contact_id === contactId && d.title.trim() && !names.has(d.title.trim().toLowerCase()));
  }

  function pickClient(value: string, name: string) {
    // One active project (or, with none, one open deal): that's almost certainly the one.
    const projectsActive = projectsOf(value).filter((pr) => !pr.archived);
    const openDeals = dealsOf(value);
    const active = projectsActive.length ? projectsActive : openDeals.length === 1 && !projectsOf(value).length ? [{ name: openDeals[0].title }] : [];
    setProjectOther(false);
    setDraft((d) => ({
      ...d, client: value, clientName: name, number: d.mode === 'invoice' ? '' : d.number,
      title: !d.title.trim() && active.length === 1 ? active[0].name : d.title,
    }));
    if (draft.mode === 'invoice') void fillInvoiceNumber(value);
    // A client tagged "Subcontract partner" (e.g. FMC Culture): subcontractor pricing on. It can still be switched off.
    const contact = value.startsWith('c:') ? data?.contacts.find((c) => c.id === value.slice(2))
      : value.startsWith('p:') ? data?.contacts.find((c) => c.portal_client_id === value.slice(2)) : undefined;
    if (draft.mode === 'estimate' && !draft.partnerPricing && (contact?.tags ?? []).some(isPartnerTag)) {
      setPartnerPricing(true);
      show(`${name} is a subcontract partner: subcontractor pricing is on.`);
    } else if (draft.mode === 'estimate' && !draft.nonprofitOn && contact?.is_nonprofit) {
      // A contact marked Nonprofit (080): the nonprofit discount is on. It can still be switched off.
      setDiscounts({ nonprofitOn: true });
      show(`${name} is a nonprofit${contact.nonprofit_verified ? ' (verified 501(c)(3))' : ''}: the nonprofit discount is on.`);
    }
  }

  function switchMode(mode: Mode) {
    if (mode === draft.mode) return;
    setDraft((d) => ({ ...d, mode, number: '', dueDate: addDays(d.issueDate, mode === 'invoice' ? 14 : 30) }));
    if (mode === 'invoice') void fillInvoiceNumber(draft.client);
    else setFromEstimateId(null);
  }

  const scrollTop = () => document.querySelector('main')?.scrollTo({ top: 0 });

  function leaveEditor() {
    if (dirty && !window.confirm('Leave without saving your changes to this estimate?')) return;
    if (editingId) {
      // Back to whatever unsaved draft was there before.
      setEditingId(null);
      setFromEstimateId(null);
      setDraft(storedDraft());
    }
    setPreviewOpen(false);
    setView('list');
    scrollTop();
  }

  function startNew(mode: Mode) {
    if (hasDraft && !window.confirm('Start fresh? The unsaved draft you had will be cleared.')) return;
    setEditingId(null);
    setFromEstimateId(null);
    setFromPhases(null);
    setNewPhases([]);
    setNewTiers([]);
    setChosenMode('list');
    setTarget(null);
    setDraft(blankDraft(mode));
    setView('edit');
    scrollTop();
  }

  /** Throws away the unsaved estimate or invoice (it was never saved or sent). */
  function discardDraft() {
    if (!window.confirm(`Delete this unsaved ${draft.mode}${draft.clientName ? ` for ${draft.clientName}` : ''}? It was never saved or sent.`)) return;
    try { localStorage.removeItem(DRAFT_KEY); } catch { /* private window */ }
    setFromEstimateId(null);
    setFromPhases(null);
    setNewPhases([]);
    setInvoiceWhen(null);
    setDraft(blankDraft(draft.mode));
    show(`Unsaved ${draft.mode} deleted.`);
  }

  function continueDraft() {
    setEditingId(null);
    setView('edit');
    scrollTop();
  }

  function clientKeyFor(est: Estimate): string {
    if (est.portal_client_id) return `p:${est.portal_client_id}`;
    if (est.crm_contact_id) return `c:${est.crm_contact_id}`;
    return '';
  }

  function openEstimate(est: Estimate) {
    const next: Draft = {
      mode: 'estimate', client: clientKeyFor(est), clientName: est.client_name, title: est.title,
      number: est.estimate_number, issueDate: est.issue_date, dueDate: est.valid_until ?? '',
      text: lineItemsToText(est.line_items), notes: est.notes ?? '', totalsOnly: est.totals_only ?? false,
      estDeposit: est.deposit_percent ? String(Number(est.deposit_percent)) : '',
      estPlan: planOf(est.payment_plan),
      estOfferPlan: !!est.offer_pay_over_time,
      partnerPricing: !!est.partner_pricing, showStandard: est.partner_show_standard !== false, social: est.partner_social ?? [],
      nonprofitOn: !!est.nonprofit_discount, nonprofitPercent: est.nonprofit_percent ? String(Number(est.nonprofit_percent)) : '', discountChoice: est.discount_choice ?? null,
    };
    setEditingId(est.id);
    setFromEstimateId(null);
    setNewPhases([]);
    setNewTiers([]);
    setChosenMode('list');
    setTarget(null);
    setDraft(next);
    setSnapshot(JSON.stringify(next));
    setView('edit');
    scrollTop();
  }

  function invoiceFromEstimate(est: Estimate) {
    if (hasDraft && !window.confirm('Turn this into an invoice? The unsaved draft you had will be replaced.')) return;
    const client = clientKeyFor(est);
    const t = today();
    const agreed = selectLines(est.line_items, (est as { selection?: LineSelection | null }).selection ?? null);
    // Monthly services stay off the project's invoice (103): their billing starts when they do.
    const lines = invoiceLines(agreed);
    setEditingId(null);
    setFromEstimateId(est.id);
    setFromDealId(est.crm_deal_id ?? null);
    setDraft({
      mode: 'invoice', client, clientName: est.client_name, title: est.title, number: '',
      // Tiers and extras (migration 061): the client's choice (or the first option, no extras).
      issueDate: t, dueDate: addDays(t, 14), text: lineItemsToText(lines), notes: est.notes ?? '',
      totalsOnly: est.totals_only ?? false,
      // The estimate's payment terms carry over: just the deposit now (migration 064).
      ...(est.deposit_percent && Number(est.deposit_percent) > 0 && Number(est.deposit_percent) < 100
        ? { depositOn: true, depositMode: 'percent' as const, depositValue: String(Number(est.deposit_percent)), depositDue: t } : {}),
    });
    void fillInvoiceNumber(client);
    if (!portalIdOf(client)) show('Pick a client with a portal login to add this invoice to their portal.', 'error');
    else if (lines.length < agreed.length) show('The monthly services aren’t on this invoice. When they start, add an invoice for them and make it recurring.');
    setView('edit');
    scrollTop();
  }

  /** "Turn into proposal": the Thrive layout with this estimate's client and lines as its pricing. */
  async function proposalFromEstimate(est: Estimate) {
    const discounts = est.line_items.filter((l) => l.amount_cents < 0).map((l) => l.name);
    if (discounts.length && !window.confirm(`Proposals can’t show a discount line, so ${discounts.join(', ')} will be left out. Make the proposal anyway?`)) return;
    setBusy(true);
    try {
      const created = await apiSend<{ id: string }>('/api/proposals', 'POST', {
        title: est.title || (est.client_name ? `Proposal for ${est.client_name}` : 'Proposal'),
        fromEstimateId: est.id,
        starter: true,
      });
      router.push(`/admin/crm/proposals/${created.id}/edit`);
    } catch (e) {
      show(e instanceof Error ? e.message : 'Could not make the proposal', 'error');
      setBusy(false);
    }
  }

  function estimateBody() {
    return {
      portal_client_id: draft.client.startsWith('p:') ? draft.client.slice(2) : null,
      crm_contact_id: draft.client.startsWith('c:') ? draft.client.slice(2) : null,
      client_name: draft.clientName,
      title: draft.title,
      line_items: items,
      notes: draft.notes || null,
      issue_date: draft.issueDate,
      valid_until: draft.dueDate || null,
      totals_only: draft.totalsOnly,
      deposit_percent: draft.estPlan ? null : (() => { const n = Number.parseFloat(draft.estDeposit ?? ''); return n > 0 && n < 100 ? n : null; })(),
      payment_plan: draft.estPlan ?? null,
      offer_pay_over_time: !!draft.estOfferPlan && !draft.estPlan,
      partner_pricing: !!draft.partnerPricing,
      partner_show_standard: draft.showStandard !== false,
      partner_social: draft.social?.length ? draft.social : null,
      nonprofit_discount: !!draft.nonprofitOn,
      nonprofit_percent: draft.nonprofitOn && npPercent !== npDefault ? npPercent : null,
      discount_choice: draft.partnerPricing && draft.nonprofitOn ? draft.discountChoice ?? null : null,
      // Made from a phased estimate's phases (migration 062): its deal, and the link back.
      ...(!editingId && fromPhases ? { crm_deal_id: fromPhases.crm_deal_id, from_phases: { estimate_id: fromPhases.estimate_id, phases: fromPhases.phases } } : {}),
    };
  }

  async function saveEstimate() {
    setBusy(true);
    // A proposal's estimate: only its payment terms are saved here (the pricing is the proposal's).
    if (editingId && linkedProposal) {
      try {
        const body = estimateBody();
        const saved = await apiSend<Estimate>(`/api/estimates/${editingId}`, 'PATCH', { deposit_percent: body.deposit_percent, payment_plan: body.payment_plan, offer_pay_over_time: body.offer_pay_over_time });
        show('Payment terms saved.');
        await load();
        openEstimate(saved);
      } catch (e) {
        show(e instanceof Error ? e.message : 'Could not save', 'error');
      }
      setBusy(false);
      return;
    }
    try {
      const saved = editingId
        ? await apiSend<Estimate>(`/api/estimates/${editingId}`, 'PATCH', estimateBody())
        : await apiSend<Estimate>('/api/estimates', 'POST', estimateBody());
      const next = { ...draft, number: saved.estimate_number };
      setEditingId(saved.id);
      setFromPhases(null);
      setDraft(next);
      setSnapshot(JSON.stringify(next));
      localStorage.removeItem(DRAFT_KEY);
      show(editingId ? 'Estimate updated.' : `Saved as ${saved.estimate_number}.`);
      await load();
    } catch (e) {
      show(e instanceof Error ? e.message : 'Could not save', 'error');
    }
    setBusy(false);
  }

  async function addToPortal() {
    if (!portalId) return;
    if (!draft.number.trim()) { show('Add an invoice number.', 'error'); return; }
    const what = depositCents
      ? `invoice ${draft.number} for ${formatLineMoney(total)}, with a ${formatLineMoney(depositCents)} deposit due ${formatDate(draft.depositDue ?? '')} (the rest stays locked until you open it),`
      : `invoice ${draft.number} for ${formatLineMoney(total)}`;
    const later = laterAt(invoiceWhen);
    if (later?.problem) { show(later.problem, 'error'); return; }
    if (!window.confirm(later
      ? `Schedule ${what} for ${draft.clientName || 'this client'}? It's added to their portal at ${formatWhen(later.iso)}, when they get an email (and a text if they've opted in). Until then they can't see it.`
      : `Add ${what} to ${draft.clientName || 'this client'}'s portal? They'll get an email (and a text if they've opted in).`)) return;
    setBusy(true);
    try {
      const params = {
        action: 'add_invoice',
        clientId: portalId,
        invoice_number: draft.number.trim(),
        project_name: draft.title.trim() || 'Creative services',
        invoice_date: draft.issueDate,
        due_date: draft.dueDate,
        status: 'due',
        line_items: items,
        notes: draft.notes,
        totals_only: draft.totalsOnly,
        ...(depositCents ? { deposit_cents: depositCents, deposit_due_date: draft.depositDue } : {}),
        ...(fromEstimateId && fromDealId ? { crm_deal_id: fromDealId } : {}),
      };
      if (later) {
        await apiSend('/api/scheduled-sends', 'POST', {
          kind: 'invoice', label: `Invoice ${draft.number.trim()} for ${draft.clientName || 'a client'}`,
          payload: { params, from_estimate_id: fromEstimateId }, send_at: later.iso,
        });
        localStorage.removeItem(DRAFT_KEY);
        setFromEstimateId(null);
        setInvoiceWhen(null);
        setDraft(blankDraft('invoice'));
        setView('list');
        setTab('invoices');
        scrollTop();
        show(`Invoice ${draft.number.trim()}: ${scheduledFor(later.iso)}`);
        await load();
        setBusy(false);
        return;
      }
      const inv = await apiSend<InvoiceRow>('/api/admin', 'POST', params);
      if (fromEstimateId) {
        await apiSend(`/api/estimates/${fromEstimateId}`, 'PATCH', { status: 'invoiced', invoice_id: inv.id }).catch(() => undefined);
      }
      localStorage.removeItem(DRAFT_KEY);
      setFromEstimateId(null);
      setDraft(blankDraft('invoice'));
      setView('list');
      setTab('invoices');
      scrollTop();
      show(`Invoice ${inv.invoice_number} added to the portal and sent.`);
      await load();
    } catch (e) {
      show(e instanceof Error ? e.message : 'Could not add the invoice', 'error');
    }
    setBusy(false);
  }

  /** Their billing address: the portal account's, else their CRM contact's. */
  function billingAddressFor(portalId?: string | null, contactId?: string | null): string | null {
    const fromPortal = portalId ? data?.clients.find((c) => c.id === portalId)?.billing_address : null;
    if (fromPortal) return fromPortal;
    const contact = data?.contacts.find((c) => (contactId && c.id === contactId) || (portalId && c.portal_client_id === portalId));
    return contact?.billing_address ?? null;
  }

  async function downloadPdf(doc: {
    kind: Mode; number: string; title: string; total: number; issue: string; due: string;
    status: string; lines: LineItem[]; notes: string | null; client: string; totalsOnly: boolean;
    /** Partner pricing (079): false hides "Standard · Partner". */
    showStandard?: boolean;
    deposit?: { cents: number; due: string; paidAt: string | null; balanceOpen: boolean } | null;
    /** Portal client id / CRM contact id: their billing address (071/072) prints under the name. */
    clientId?: string | null;
    contactId?: string | null;
  }) {
    const { generateInvoicePDF } = await import('@/lib/invoicePDF');
    const address = billingAddressFor(doc.clientId, doc.contactId);
    await generateInvoicePDF({
      kind: doc.kind, invoice_number: doc.number || 'Draft', project_name: doc.title, amount_cents: doc.total,
      invoice_date: doc.issue, due_date: doc.due, status: doc.status, line_items: doc.lines, notes: doc.notes,
      totals_only: doc.totalsOnly,
      show_standard: doc.showStandard !== false,
      ...(doc.deposit ? { deposit_cents: doc.deposit.cents, deposit_due_date: doc.deposit.due, deposit_paid_at: doc.deposit.paidAt, balance_open: doc.deposit.balanceOpen } : {}),
    }, doc.client || null, { address });
  }

  const draftPdf = () => downloadPdf({ kind: draft.mode, number: draft.number, title: draft.title, total, issue: draft.issueDate, due: draft.dueDate, status: 'due', lines: items, notes: draft.notes || null, client: draft.clientName, clientId: portalId, contactId: draft.client.startsWith('c:') ? draft.client.slice(2) : null, totalsOnly: draft.totalsOnly, showStandard: draft.showStandard,
    deposit: depositCents ? { cents: depositCents, due: draft.depositDue ?? '', paidAt: null, balanceOpen: false } : null });
  const estimatePdf = (est: Estimate) => downloadPdf({ kind: 'estimate', number: est.estimate_number, title: est.title, total: est.total_cents, issue: est.issue_date, due: est.valid_until ?? '', status: est.status, lines: est.line_items, notes: est.notes, client: est.client_name, clientId: est.portal_client_id, contactId: est.crm_contact_id, totalsOnly: est.totals_only ?? false, showStandard: est.partner_show_standard !== false });

  /** Turns on the rest of a deposit invoice; the client is emailed (and texted if opted in). */
  async function openBalance() {
    if (!opening) return;
    setBusy(true);
    try {
      await apiSend('/api/admin', 'POST', { action: 'open_balance', id: opening.id, due_date: opening.due });
      setOpening(null);
      show('The balance is open and the client has been told.');
      await load();
    } catch (e) {
      show(e instanceof Error ? e.message : 'Could not open the balance', 'error');
    }
    setBusy(false);
  }

  /** Cancels a scheduled send (or dismisses one that failed). */
  async function cancelScheduled(row: Scheduled) {
    const what = row.kind === 'invoice' ? `invoice ${row.invoice_number ?? ''}`.trim() : row.label || 'this send';
    if (row.status === 'scheduled' && !window.confirm(`Cancel the scheduled ${what}? Nothing is sent.`)) return;
    try {
      await apiSend(`/api/scheduled-sends?id=${row.id}`, 'DELETE');
      show(row.status === 'failed' ? 'Dismissed.' : 'Cancelled. Nothing was sent.');
      loadScheduled();
    } catch (e) {
      show(e instanceof Error ? e.message : 'Could not cancel it', 'error');
    }
  }
  const scheduledFor_ = (kind: Scheduled['kind'], id: string) => scheduled.find((r) => r.kind === kind && r.target_id === id);

  /** Opens the Send dialog with their email filled in when it's on file. */
  async function startSend(est: Estimate) {
    setSending({ est, email: '', note: '', loading: true, when: null, mode: 'email', phone: '', message: '' });
    try {
      const r = await apiGet<{ email: string; name: string; phone: string; link: string; total: string; was: string | null; title: string; partner?: boolean; options?: string | null }>(`/api/estimates/${est.id}/send`);
      setSending((cur) => (cur && cur.est.id === est.id ? {
        ...cur, email: cur.email || r.email, phone: cur.phone || r.phone, message: cur.message || estimateTextMessage(r), partner: !!r.partner, loading: false,
      } : cur));
    } catch {
      setSending((cur) => (cur ? { ...cur, loading: false } : cur));
    }
  }

  /**
   * Text it from Google Voice (no API): copy the message, open Voice on their
   * number — both inside the click so the browser allows them — then log it.
   */
  async function textEstimate() {
    if (!sending?.phone || !sending.message) return;
    const { est, phone, message } = sending;
    // Copy first: once the new tab opens, this page loses focus and the clipboard may refuse.
    const copying = navigator.clipboard?.writeText(message).then(() => true, () => false) ?? Promise.resolve(false);
    window.open(googleVoiceUrl(phone), '_blank', 'noopener');
    const copied = await copying;
    setSending({ ...sending, loading: true });
    try {
      await apiSend(`/api/estimates/${est.id}/text`, 'POST', { phone, message });
      setSending(null);
      show(copied ? 'Message copied. Paste it into Google Voice and send.' : 'Google Voice is open. Copy the message from the estimate’s timeline entry.');
      await load();
    } catch (e) {
      setSending((cur) => (cur ? { ...cur, loading: false } : cur));
      show(e instanceof Error ? e.message : 'Could not log the text', 'error');
    }
  }

  /** Emails the estimate PDF (made here, exactly as the PDF button makes it). */
  async function sendEstimate() {
    if (!sending) return;
    const est = sending.est;
    setSending({ ...sending, loading: true });
    try {
      const { generateInvoicePDF } = await import('@/lib/invoicePDF');
      const pdf = await generateInvoicePDF({
        kind: 'estimate', invoice_number: est.estimate_number, project_name: est.title, amount_cents: est.total_cents,
        invoice_date: est.issue_date, due_date: est.valid_until ?? '', status: est.status, line_items: est.line_items,
        notes: est.notes, totals_only: est.totals_only ?? false, show_standard: est.partner_show_standard !== false,
        deposit_percent: est.deposit_percent ?? null, payment_plan: est.payment_plan ?? null,
        pay_over_time: offersPayOverTime(est),
      }, est.client_name || null, { output: 'base64', address: billingAddressFor(est.portal_client_id, est.crm_contact_id) });
      const later = laterAt(sending.when);
      if (later) {
        if (later.problem) throw new Error(later.problem);
        await apiSend('/api/scheduled-sends', 'POST', {
          kind: 'estimate', target_id: est.id, label: `Estimate ${est.estimate_number} to ${sending.email}`,
          payload: { email: sending.email, note: sending.note, pdf }, send_at: later.iso,
        });
        setSending(null);
        show(`${est.estimate_number} to ${sending.email}: ${scheduledFor(later.iso)}`);
        await load();
        return;
      }
      await apiSend(`/api/estimates/${est.id}/send`, 'POST', { email: sending.email, note: sending.note, pdf });
      setSending(null);
      show(`${est.estimate_number} sent to ${sending.email}.`);
      await load();
    } catch (e) {
      setSending((cur) => (cur ? { ...cur, loading: false } : cur));
      show(e instanceof Error ? e.message : 'Could not send it', 'error');
    }
  }

  async function setStatus(est: Estimate, status: EstimateStatus) {
    try {
      await apiSend(`/api/estimates/${est.id}`, 'PATCH', { status });
      await load();
    } catch (e) {
      show(e instanceof Error ? e.message : 'Could not update', 'error');
    }
  }

  async function remove(est: Estimate) {
    if (!window.confirm(`Delete estimate ${est.estimate_number}?`)) return;
    try {
      await apiSend(`/api/estimates/${est.id}`, 'DELETE');
      if (editingId === est.id) { setEditingId(null); setDraft(storedDraft()); setView('list'); }
      await load();
      show(`Deleted ${est.estimate_number}.`);
    } catch (e) {
      show(e instanceof Error ? e.message : 'Could not delete', 'error');
    }
  }

  // An unpaid invoice can always be deleted (nothing paid on it: no deposit either).
  async function removeInvoice(inv: InvoiceRow) {
    if (!window.confirm(`Delete invoice ${inv.invoice_number}? It leaves the client’s portal too.`)) return;
    try {
      await apiSend('/api/admin', 'POST', { action: 'delete_invoice', id: inv.id });
      await load();
      show(`Deleted ${inv.invoice_number}.`);
    } catch (e) {
      show(e instanceof Error ? e.message : 'Could not delete', 'error');
    }
  }

  // Price list rules, read from what's in the box now (so deleting a line by hand counts).
  const lineNames = items.map((it) => it.name);
  const missing = catalog ? missingRequired(catalog, lineNames) : [];
  // A website retainer includes the Basic care plan (103): warn when both are on (options apart).
  const covered = coveredCare(items);
  const suggestions = catalog ? suggestionsFor(catalog, lineNames).filter((sg) => !(isBasicCare(sg.name) && lineNames.some(isRetainer))) : [];
  // Email setup (084): Nonprofit email setup and Domain + email setup never on one estimate.
  const emailClash = emailSetupConflict(lineNames);
  const clientContact = draft.client.startsWith('c:') ? data?.contacts.find((c) => c.id === draft.client.slice(2))
    : draft.client.startsWith('p:') ? data?.contacts.find((c) => c.portal_client_id === draft.client.slice(2)) : undefined;
  const nonprofitClient = !!clientContact?.is_nonprofit || (!isInvoice && !!draft.nonprofitOn);

  const categoryName = (item: PriceItem) => catalog?.categories.find((c) => c.id === item.category_id)?.name ?? 'Other';

  // List · Tiers · Phases (migration 061/062): the lines decide once they're grouped.
  const priceMode: PriceMode = isPhased(items) ? 'phases' : tiersOf(items).length ? 'tiers' : chosenMode;
  const tierNames = [...new Set([...tiersOf(items), ...newTiers])];
  const phaseList: { name: string; terms: string; timeline?: string }[] = [...phasesOf(items).map((ph) => ({ name: ph.name, terms: ph.terms, timeline: ph.timeline })), ...newPhases.filter((x) => !items.some((it) => it.phase === x.name))];
  const groups: Group[] = priceMode === 'list' ? []
    : priceMode === 'tiers' ? [{ kind: 'shared', name: '' }, ...tierNames.map((name) => ({ kind: 'tier' as const, name }))]
    : [...phaseList.map((ph) => ({ kind: 'phase' as const, name: ph.name })), ...(items.some((it) => !it.phase) ? [{ kind: 'loose' as const, name: '' }] : [])];
  const inGroup = (g: Group, it: LineItem) =>
    g.kind === 'shared' ? !it.tier : g.kind === 'tier' ? it.tier === g.name : g.kind === 'loose' ? !it.phase : it.phase === g.name;
  const tagOf = (g: Group | null) =>
    g?.kind === 'tier' ? { tier: g.name } : g?.kind === 'phase' ? {
      phase: g.name,
      phase_terms: phaseList.find((x) => x.name === g.name)?.terms || undefined,
      phase_timeline: phaseList.find((x) => x.name === g.name)?.timeline || undefined,
    } : {};
  const groupLabel = (g: Group) => g.kind === 'shared' ? 'Every option' : g.kind === 'tier' ? g.name : g.kind === 'phase' ? g.name : 'Not in a phase';

  /**
   * Subcontractor pricing on/off (079): lines from the price list switch between
   * their partner and standard prices; lines set by hand stay. On adds the
   * partner note (editable); off takes it out again if it wasn't changed.
   */
  /** This estimate's nonprofit %: its own, else the default. */
  const npPercent = (() => { const n = Number((draft.nonprofitPercent ?? '').replace(/[%\s]/g, '')); return n > 0 && n <= 100 ? n : npDefault; })();

  /**
   * Subcontractor pricing / the nonprofit discount changed (079 / 080): the
   * lines are worked out again — price list lines switch between partner and
   * standard prices (lines priced by hand stay), the nonprofit line comes and
   * goes — and each discount's note is added or taken out.
   */
  function setDiscounts(patch: { partnerPricing?: boolean; nonprofitOn?: boolean; nonprofitPercent?: string; discountChoice?: 'partner' | 'nonprofit' | null }) {
    const next = { ...draft, ...patch };
    const pct = (() => { const n = Number((next.nonprofitPercent ?? '').replace(/[%\s]/g, '')); return n > 0 && n <= 100 ? n : npDefault; })();
    const before = parseLineItems(draft.text).items;
    const { items: after, conflict } = withDiscounts(before, next, pct);
    const changed = after.length !== before.length || after.some((it, i) => it.amount_cents !== before[i]?.amount_cents || it.name !== before[i]?.name);
    let notes = next.partnerPricing ? addNote(draft.notes, PARTNER_NOTE) : dropNote(draft.notes, PARTNER_NOTE);
    notes = next.nonprofitOn ? addNote(notes, NONPROFIT_NOTE) : dropNote(notes, NONPROFIT_NOTE);
    setDraft((d) => ({
      ...d, ...patch, notes, text: changed ? lineItemsToText(after) : d.text,
      // Partners see every line (the breakdown they price their proposal from), not category subtotals.
      ...(patch.partnerPricing ? { totalsOnly: false } : {}),
      ...(!(next.partnerPricing && next.nonprofitOn) ? { discountChoice: null } : {}),
    }));
    if (conflict && (patch.partnerPricing || patch.nonprofitOn)) {
      show(`Both discounts are on and they don’t stack: using ${conflict.pick === 'partner' ? 'partner pricing' : 'the nonprofit discount'}, the lower total (${formatLineMoney(Math.min(conflict.partner, conflict.nonprofit))}).`);
    }
  }
  const setPartnerPricing = (on: boolean) => setDiscounts({ partnerPricing: on });

  /** "Partner – Social media management" saved: its lines replace the ones it wrote before (in that option). */
  function saveSocial(config: SocialConfig) {
    const lines = socialLines(config, partnerRates).map((x) => x.line);
    const kept = items.filter((it) => !(isSocialLine(it.name) && (it.tier ?? null) === config.tier));
    // Into the option it's for: after that option's other lines; or at the end.
    const at = config.tier ? kept.map((it) => it.tier).lastIndexOf(config.tier) + 1 || kept.length : kept.length;
    const next = [...kept.slice(0, at), ...lines, ...kept.slice(at)];
    setDraft((d) => ({
      ...d, text: lineItemsToText(next),
      social: [...(d.social ?? []).filter((c) => c.tier !== config.tier), config],
    }));
    setSocialFor(null);
    show(`Social media: ${lines.length} line${lines.length === 1 ? '' : 's'} ${draft.social?.some((c) => c.tier === config.tier) ? 'updated' : 'added'}.`);
  }

  /**
   * With the nonprofit discount on, a care plan or retainer has a monthly
   * discount line of its own (103): it comes and goes with them.
   */
  function withDiscountLines(text: string): string {
    if (isInvoice || !draft.nonprofitOn) return text;
    const now = parseLineItems(text).items;
    const names = (xs: LineItem[]) => xs.filter((it) => NONPROFIT_LINE.test(it.name)).map((it) => it.name).join('\n');
    if (!names(now)) return text;
    const next = withNonprofit(now, npPercent);
    return names(next) === names(now) ? text : lineItemsToText(next);
  }

  /** Adds catalog items (and anything they require): under their category headings, into the card they were added from. */
  function insertItems(picksIn: Pick[], into: Group | null = target) {
    if (!catalog) return;
    // Hosted website services (080): the platform goes in the line's description.
    // A description that already names "Wix or Squarespace" just names the one they're on.
    const picks = picksIn.map((pk) => (pk.platform ? { ...pk, item: { ...pk.item, description: onPlatform(pk.item.description ?? '', pk.platform) } } : pk));
    const added: string[] = [];
    let text = draft.text;
    if (!into || isInvoice) {
      const byCategory = new Map<string, string[]>();
      for (const { item, qty } of picks) {
        const cat = categoryName(item);
        byCategory.set(cat, [...(byCategory.get(cat) ?? []), itemLine(item, qty, !!draft.partnerPricing)]);
      }
      for (const [cat, lines] of byCategory) text = insertUnderHeading(text, cat, lines);
      for (const { item, required } of missingRequired(catalog, parseLineItems(text).items.map((it) => it.name))) {
        text = insertUnderHeading(text, categoryName(required), [itemLine(required, 1, !!draft.partnerPricing)]);
        added.push(`${required.name} added: required with ${item.name}`);
      }
    } else {
      const asItem = (item: PriceItem, qty = 1) => ({ ...parseLineItems(itemLine(item, qty, !!draft.partnerPricing)).items[0], category: categoryName(item) });
      const fresh = picks.map(({ item, qty }) => asItem(item, qty)).filter((x) => x.name);
      const names = [...items.map((it) => it.name), ...fresh.map((x) => x.name)];
      for (const { item, required } of missingRequired(catalog, names)) {
        fresh.push(asItem(required));
        added.push(`${required.name} added: required with ${item.name}`);
      }
      text = addToGroupInText(text, fresh, tagOf(into));
    }
    set('text', withDiscountLines(text));
    // Email setup (084): the mailbox subscription note, once.
    if (picks.some(({ item }) => isEmailSetup(item.name)) && !draft.notes.includes(EMAIL_SETUP_NOTE)) {
      setDraft((d) => ({ ...d, notes: addNote(d.notes, EMAIL_SETUP_NOTE) }));
      added.push('Mailbox subscription note added to the notes');
    }
    setDrawer(false);
    // An item with default payment terms (070) sets an estimate's, if none are chosen yet.
    const terms = isInvoice || draft.estPlan || (draft.estDeposit ?? '') !== '' ? null : picks.find(({ item }) => item.deposit_percent)?.item;
    if (terms) {
      setDraft((d) => ({ ...d, estDeposit: String(terms.deposit_percent) }));
      added.push(`Payment terms set to ${terms.deposit_percent}% up front, the rest on final approval (from ${terms.name})`);
    }
    show(added.length ? added.join('. ') : `Added ${picks.length} item${picks.length === 1 ? '' : 's'}${into && !isInvoice ? ` to ${groupLabel(into)}` : ''}.`);
  }

  /** List · Tiers · Phases. Tiers and phases swap one for one; the list takes every line out of its group. */
  function switchPriceMode(next: PriceMode) {
    if (next === priceMode) return;
    const strip = (it: LineItem): LineItem => { const n = { ...it }; delete n.tier; delete n.phase; delete n.phase_terms; delete n.phase_timeline; return n; };
    if (next === 'list') {
      if (items.some((it) => it.tier || it.phase) && !window.confirm(`Take every item out of its ${priceMode === 'tiers' ? 'tier' : 'phase'}? The items stay, as one list.`)) return;
      if (items.length) set('text', lineItemsToText(items.map(strip)));
      setNewTiers([]); setNewPhases([]);
    } else if (next === 'phases') {
      const first = tierNames[0] ?? 'Phase 1';
      if (items.length) set('text', groupedText(items.map((it) => { const n = strip(it); delete n.optional; n.phase = it.tier || first; return n; })));
      setNewPhases([...new Set([first, ...tierNames])].map((name) => ({ name, terms: '' })));
      setNewTiers([]);
    } else {
      if (items.length) set('text', groupedText(items.map((it) => { const n = strip(it); if (it.phase) n.tier = it.phase; return n; })));
      setNewTiers(phaseList.map((ph) => ph.name));
      setNewPhases([]);
    }
    setChosenMode(next);
    setTarget(null);
  }

  function addGroup() {
    const name = groupDraft.name.trim().replace(/\|/g, ' ').slice(0, 80);
    if (!name || /^(none|end|no phase|all|shared)$/i.test(name)) return;
    if (priceMode === 'tiers' && !tierNames.includes(name)) setNewTiers((cur) => [...cur, name]);
    if (priceMode === 'phases' && !phaseList.some((x) => x.name === name)) setNewPhases((cur) => [...cur, { name, terms: groupDraft.terms.replace(/[|\r\n]+/g, ' ').trim().slice(0, 300) }]);
    setGroupDraft({ name: '', terms: '' });
  }

  function renameGroup(g: Group, to: string) {
    const name = to.trim().replace(/\|/g, ' ').slice(0, 80);
    if (!name || name === g.name || (g.kind === 'tier' ? tierNames.includes(name) : phaseList.some((x) => x.name === name))) return;
    if (g.kind === 'tier') {
      setNewTiers((cur) => cur.map((t) => (t === g.name ? name : t)));
      if (items.some((it) => it.tier === g.name)) set('text', lineItemsToText(items.map((it) => (it.tier === g.name ? { ...it, tier: name } : it))));
    } else {
      setNewPhases((cur) => cur.map((x) => (x.name === g.name ? { ...x, name } : x)));
      if (items.some((it) => it.phase === g.name)) set('text', lineItemsToText(items.map((it) => (it.phase === g.name ? { ...it, phase: name } : it))));
    }
    if (target?.kind === g.kind && target.name === g.name) setTarget({ ...g, name });
  }

  function removeGroup(g: Group) {
    const count = items.filter((it) => inGroup(g, it)).length;
    if (count && !window.confirm(`Remove ${g.name} and its ${count} item${count === 1 ? '' : 's'}?`)) return;
    if (g.kind === 'tier') setNewTiers((cur) => cur.filter((t) => t !== g.name));
    else setNewPhases((cur) => cur.filter((x) => x.name !== g.name));
    if (count) set('text', withDiscountLines(lineItemsToText(items.filter((it) => !inGroup(g, it)))));
    if (target?.kind === g.kind && target.name === g.name) setTarget(null);
  }

  /** Moves a line to another tier or phase. */
  function moveBlock(b: LineBlock, g: Group) {
    const idx = blocks.filter((x) => x.item).indexOf(b);
    if (idx < 0) return;
    if (g.kind === 'phase') set('text', setPhaseInText(draft.text, idx, g.name, phaseList.find((x) => x.name === g.name)?.terms ?? ''));
    else if (g.kind === 'tier' || g.kind === 'shared') set('text', setTierInText(draft.text, idx, g.kind === 'tier' ? g.name : null));
  }

  /** Opens the price list or the custom item form for one card. */
  function addTo(g: Group | null, how: 'list' | 'custom') {
    setTarget(g);
    if (how === 'list') setDrawer(true);
    else setCustomOpen(true);
  }

  const blocks = lineBlocks(draft.text);

  /** Removes one item's lines, and its heading if nothing is left under it. */
  function removeBlock(b: LineBlock) {
    const lines = draft.text.split('\n');
    lines.splice(b.start, b.end - b.start + 1);
    // Drop headings left with no items, and doubled blank lines.
    const kept = lines.filter((l, i) => {
      if (!/^#+\s+/.test(l)) return true;
      for (let j = i + 1; j < lines.length; j++) {
        if (/^#+\s+/.test(lines[j])) return false;
        if (lines[j].trim() && !lines[j].trim().startsWith('//')) return true;
      }
      return false;
    });
    const text = kept.join('\n').replace(/\n{3,}/g, '\n\n').replace(/^\n+/, '');
    set('text', withDiscountLines(text));
    // The last email setup item gone (084): its note goes too (unless it was edited).
    if (b.item && isEmailSetup(b.item.name) && !parseLineItems(text).items.some((it) => isEmailSetup(it.name))) {
      setDraft((d) => ({ ...d, notes: dropNote(d.notes, EMAIL_SETUP_NOTE).replace(/\n{3,}/g, '\n\n').trim() }));
    }
  }

  /** Out-of-scope work: what the work is, typed on its row (always shown to the client). */
  function describeBlock(b: LineBlock, text: string) {
    if (!b.item) return;
    const lines = draft.text.split('\n');
    const monthly = isMonthly(b.item);
    const clean = text.replace(/[|\t\r\n]+/g, ' ').replace(/^[~\s]+/, '');
    const next: LineItem = { ...b.item, description: monthly ? `${clean} /mo` : clean };
    delete next.hide_description;
    lines.splice(b.start, b.end - b.start + 1, ...lineText(next).split('\n'));
    set('text', lines.join('\n'));
  }

  /** A price typed on the row (e.g. the client's platform plan): rewrites just that item's lines. */
  function priceBlock(b: LineBlock, cents: number) {
    if (!b.item || cents === b.item.amount_cents) return;
    const lines = draft.text.split('\n');
    // Priced by hand: no longer the standard or partner price, so those references go.
    const next: LineItem = { ...b.item, amount_cents: cents };
    delete next.standard_cents;
    delete next.partner_cents;
    lines.splice(b.start, b.end - b.start + 1, ...lineText(next).split('\n'));
    set('text', lines.join('\n'));
  }

  /** "Show description" on one line: rewrites just that item's lines. */
  function toggleDescription(b: LineBlock) {
    if (!b.item) return;
    const lines = draft.text.split('\n');
    const next: LineItem = { ...b.item, hide_description: !b.item.hide_description };
    if (!next.hide_description) delete next.hide_description;
    lines.splice(b.start, b.end - b.start + 1, ...lineText(next).split('\n'));
    set('text', lines.join('\n'));
  }

  /** Optional (migration 061): an extra the client can tick — rewrites just that item's lines. */
  function toggleOptional(b: LineBlock) {
    if (!b.item) return;
    const lines = draft.text.split('\n');
    const next: LineItem = { ...b.item, optional: !b.item.optional };
    if (!next.optional) delete next.optional;
    lines.splice(b.start, b.end - b.start + 1, ...lineText(next).split('\n'));
    set('text', lines.join('\n'));
  }

  function setPhaseTerms(name: string, terms: string) {
    setNewPhases((cur) => cur.map((p) => (p.name === name ? { ...p, terms } : p)));
    if (items.some((it) => it.phase === name)) set('text', setPhaseTermsInText(draft.text, name, terms));
  }

  /** A phase's timeline ("4–6 weeks"), shown in its title. */
  function setPhaseTimeline(name: string, timeline: string) {
    setNewPhases((cur) => cur.map((p) => (p.name === name ? { ...p, timeline } : p)));
    if (items.some((it) => it.phase === name)) set('text', setPhaseTimelineInText(draft.text, name, timeline));
  }

  /** "Make an estimate" from a phased estimate's phases: a new draft with just those lines and their terms. */
  function estimateFromPhases(est: Estimate, phases: string[], end: 'low' | 'high' = 'low') {
    if (!phases.length) return;
    if (hasDraft && !window.confirm('Start a new estimate from these phases? The unsaved draft you had will be replaced.')) return;
    const terms = phaseTermsNote(est.line_items, phases);
    const t = today();
    setEditingId(null);
    setFromEstimateId(null);
    setNewPhases([]);
    setFromPhases({ estimate_id: est.id, estimate_number: est.estimate_number, phases, crm_deal_id: est.crm_deal_id ?? null });
    setDraft({
      ...blankDraft('estimate'), client: clientKeyFor(est), clientName: est.client_name,
      title: [est.title, phases.join(' + ')].filter(Boolean).join(' — ').slice(0, 200),
      issueDate: t, dueDate: addDays(t, 30),
      text: lineItemsToText(phaseLines(est.line_items, phases, end)),
      notes: terms, totalsOnly: est.totals_only ?? false,
      // The phase's terms set the deposit ("50% to start" → 50%), when every chosen phase agrees.
      estDeposit: (() => {
        const pcts = [...new Set(phasesOf(est.line_items).filter((ph) => phases.includes(ph.name)).map((ph) => depositPercentFromTerms(ph.terms)))];
        return pcts.length === 1 && pcts[0] ? String(pcts[0]) : '';
      })(),
    });
    setView('edit');
    scrollTop();
    show(`New estimate from ${phases.join(', ')}. Check it, save, then send.`);
  }

  /** Pay over time on request (082): save their plan on the estimate and send the invoice. */
  async function sendPlan(est: Estimate, plan: PlanPayment[]) {
    const who = est.client_name || 'them';
    if (!window.confirm(`Send ${who} the invoice with this ${plan.length}-payment plan?\n\nPayment 1 (${formatLineMoney(plan[0].cents)}) is due now; the others come due on their dates, counted from today.`)) return;
    setBusy(true);
    try {
      const r = await apiSend<{ newPortal: boolean; inviteError?: string | null }>(`/api/estimates/${est.id}/plan`, 'POST', { payment_plan: plan });
      show(r.newPortal
        ? (r.inviteError ? `Portal and invoice made, but the email didn’t send: ${r.inviteError}` : `Portal set up and the invoice sent — ${who} has been emailed.`)
        : `Invoice sent with the payment plan — ${who} has been emailed.`, r.inviteError ? 'error' : undefined);
      await load();
      setView('list');
      scrollTop();
    } catch (e) {
      show(e instanceof Error ? e.message : 'Could not send the invoice', 'error');
    }
    setBusy(false);
  }

  /** The deposit percent of the proposal an estimate belongs to, as the builder's text ('' = none). */
  function proposalDepositFor(estId: string): string {
    const n = Number(data?.proposalLinks?.find((l) => l.estimate_id === estId)?.deposit_percent ?? 0);
    return n > 0 && n < 100 ? String(n) : '';
  }

  /** The final estimate from a price range (migration 063): the chosen end's items, as a plain estimate. */
  function estimateFromRange(est: Estimate, end: 'low' | 'high') {
    if (hasDraft && !window.confirm('Start the final estimate? The unsaved draft you had will be replaced.')) return;
    const sel = (est as { selection?: LineSelection | null }).selection ?? null;
    const t = today();
    setEditingId(null);
    setFromEstimateId(null);
    setNewPhases([]);
    setNewTiers([]);
    setChosenMode('list');
    setFromPhases({ estimate_id: est.id, estimate_number: est.estimate_number, phases: ['Final estimate'], crm_deal_id: est.crm_deal_id ?? null });
    setDraft({
      ...blankDraft('estimate'), client: clientKeyFor(est), clientName: est.client_name,
      title: est.title, issueDate: t, dueDate: addDays(t, 30),
      text: lineItemsToText(rangeLines(est.line_items, end, sel)),
      notes: est.notes ?? '', totalsOnly: est.totals_only ?? false,
      // The proposal's deposit (a range's estimate doesn't keep one itself).
      estDeposit: proposalDepositFor(est.id),
    });
    setView('edit');
    scrollTop();
    show(`Final estimate from the ${end} end. Adjust it, save, then send.`);
  }

  /** "Extra page (x3)": changes the quantity of a per-unit price list item. */
  function setBlockQty(b: LineBlock, item: PriceItem, qty: number) {
    const lines = draft.text.split('\n');
    // A hosted service keeps its platform (080) in the description.
    const description = onPlatform(item.description, platformOf(item.description, b.item?.description ?? ''));
    lines[b.start] = itemLine({ ...item, description }, Math.max(1, Math.min(999, qty)), !!draft.partnerPricing);
    set('text', lines.join('\n'));
  }

  function addCustom() {
    const price = custom.price.trim() || 'Included';
    const description = [custom.description.trim(), custom.monthly ? '/mo' : ''].filter(Boolean).join(' ');
    const line = [custom.name.trim(), description, price].filter(Boolean).join(' | ').replace(/\t/g, ' ');
    const parsed = parseLineItems(line);
    if (!custom.name.trim()) { setCustomError('Give it a name'); return; }
    if (custom.name.includes('|') || custom.description.includes('|')) { setCustomError('Leave out the | character'); return; }
    if (parsed.problems.length || !parsed.items.length) { setCustomError('Try a price like $500, 3h @ $45, -$100 or Included'); return; }
    const text = target
      ? addToGroupInText(draft.text, parsed.items, tagOf(target))
      : /^#+\s+/m.test(draft.text)
      ? insertUnderHeading(draft.text, 'Custom items', [line])
      : `${draft.text.replace(/\s+$/, '')}${draft.text.trim() ? '\n' : ''}${line}\n`;
    set('text', withDiscountLines(text));
    setCustom({ name: '', description: '', price: '', monthly: false });
    setCustomError('');
    show(`Added ${custom.name.trim()}${target ? ` to ${groupLabel(target)}` : ''}.`);
  }

  const clientNameById = new Map(data.clients.map((c) => [c.id, clientLabel(c)]));
  // Pay over time (069): the payments must add up to the total.
  const planIssue = !isInvoice && draft.estPlan ? planProblem(draft.estPlan, total) : null;
  const canSave = items.length > 0 && problems.length === 0 && missing.length === 0 && !emailClash && !depositProblem && !planIssue;
  const editingEstimate = editingId ? data.estimates.find((e) => e.id === editingId) : undefined;
  /** The proposal an estimate belongs to: its pricing is the source. */
  const proposalOf = (estId: string | undefined) => (estId ? data.proposalLinks?.find((l) => l.estimate_id === estId) : undefined);
  const linkedProposal = proposalOf(editingEstimate?.id);
  // A proposal's estimate can still change its payment terms (and only those).
  const termsChanged = !!editingEstimate && (
    JSON.stringify(planOf(editingEstimate.payment_plan)) !== JSON.stringify(draft.estPlan ?? null)
    || (!!editingEstimate.offer_pay_over_time !== (!!draft.estOfferPlan && !draft.estPlan))
    || (draft.estPlan ? false : (Number.parseFloat(draft.estDeposit ?? '') || 0) !== Number(editingEstimate.deposit_percent ?? 0)));

  // The custom item form: inside the tier or phase card it was opened from, else under the list.
  const customForm = (
              <div className={s.customForm}>
                <div className={s.customHead}>
                  <strong>Custom item{target ? ` — ${groupLabel(target)}` : ''}</strong>
                  <button type="button" className={s.iconBtn} aria-label="Close custom item" onClick={() => { setCustomOpen(false); setCustomError(''); }}>×</button>
                </div>
                <div className={s.customFields}>
                  <label className={s.wide}>
                    <span className={p.label}>Name</span>
                    <input className={p.input} value={custom.name} autoFocus placeholder="e.g. Event signage"
                      onChange={(e) => setCustom((c) => ({ ...c, name: e.target.value }))}
                      onKeyDown={(e) => e.key === 'Enter' && addCustom()} />
                  </label>
                  <label className={s.wide}>
                    <span className={p.label}>Description (optional)</span>
                    <input className={p.input} value={custom.description} placeholder="What’s included"
                      onChange={(e) => setCustom((c) => ({ ...c, description: e.target.value }))}
                      onKeyDown={(e) => e.key === 'Enter' && addCustom()} />
                  </label>
                  <label>
                    <span className={p.label}>Price</span>
                    <input className={p.input} value={custom.price} placeholder="$250, 3h @ $45, Included" inputMode="text"
                      onChange={(e) => setCustom((c) => ({ ...c, price: e.target.value }))}
                      onKeyDown={(e) => e.key === 'Enter' && addCustom()} />
                  </label>
                  <label className={s.monthlyCheck}>
                    <input type="checkbox" checked={custom.monthly} onChange={(e) => setCustom((c) => ({ ...c, monthly: e.target.checked }))} />
                    Monthly
                  </label>
                </div>
                {customError && <p className={s.warn}>{customError}</p>}
                <div className={s.customActions}>
                  <button type="button" className={`${p.btn} ${p.btnPrimary}`} onClick={addCustom}>Add item</button>
                  <button type="button" className={s.textLink} aria-expanded={textOpen} onClick={() => setTextOpen((v) => !v)}>
                    {textOpen ? 'Hide the text editor' : 'Or edit the whole list as text'}
                  </button>
                </div>
              </div>
  );

  // ── List view ─────────────────────────────────────────────────────────────
  if (view === 'list') {
    const q = query.trim().toLowerCase();
    const estimates = data.estimates.filter((e) => !q || `${e.estimate_number} ${e.client_name} ${e.title}`.toLowerCase().includes(q));
    const invoices = data.invoices.filter((i) => !q || `${i.invoice_number} ${clientNameById.get(i.client_id) ?? ''} ${i.project_name}`.toLowerCase().includes(q));
    const scheduledInvoices = scheduled.filter((r) => r.kind === 'invoice' && (!q || `${r.invoice_number ?? ''} ${(r.client_id && clientNameById.get(r.client_id)) || ''} ${r.project_name ?? ''}`.toLowerCase().includes(q)));
    const open = data.estimates.filter((e) => e.status === 'draft' || e.status === 'sent');
    const accepted = data.estimates.filter((e) => e.status === 'accepted');
    const unpaid = data.invoices.filter((i) => i.status !== 'paid');
    const overdue = unpaid.filter((i) => /overdue/i.test(invoiceState(i).label));
    const sumEst = (xs: Estimate[]) => xs.reduce((n, x) => n + x.total_cents, 0);
    // What's still owed (a paid deposit taken off).
    const sumInv = (xs: InvoiceRow[]) => xs.reduce((n, x) => n + remainingCents(x), 0);

    return (
      <div className={w.page}>
        <div className={w.head}>
          <div>
            <h1 className={w.title}>Estimates &amp; Invoices</h1>
            <p className={w.sub}>Build one from your price list or type it out, then download the PDF or send the invoice to their portal.</p>
          </div>
          <div className={w.headActions}>
            <Link href="/admin/price-list" className={p.btn}>Price list</Link>
            <button type="button" className={p.btn} onClick={() => startNew('invoice')}>New invoice</button>
            <button type="button" className={`${p.btn} ${p.btnPrimary}`} onClick={() => startNew('estimate')}>New estimate</button>
          </div>
        </div>

        {!data.ready && (
          <p className={s.notice}>
            Run <code>supabase/migrations/039_invoice_estimate_builder.sql</code> in Supabase to save estimates and invoice lines. Until then you can still build and download PDFs.
          </p>
        )}

        {hasDraft && (
          <div className={s.draftBanner}>
            <div>
              <strong>Unsaved {draft.mode}</strong>
              <span className={w.muted}> · {[draft.clientName, draft.title, items.length ? formatLineMoney(total) : ''].filter(Boolean).join(' · ') || 'started'}</span>
            </div>
            <span style={{ display: 'inline-flex', gap: 8 }}>
              <button type="button" className={`${p.btn} ${p.btnSmall}`} style={{ background: '#fff', color: '#141414' }} onClick={discardDraft}>Delete</button>
              <button type="button" className={`${p.btn} ${p.btnSmall} ${p.btnPrimary}`} onClick={continueDraft}>Continue</button>
            </span>
          </div>
        )}

        <div className={`${w.statRow} ${s.stats}`}>
          <div className={w.stat}>
            <p className={w.statLabel}>Open estimates</p>
            <p className={w.statValue}>{formatLineMoney(sumEst(open))}</p>
            <p className={w.statNote}>{open.length} draft or sent</p>
          </div>
          <div className={w.stat}>
            <p className={w.statLabel}>Accepted</p>
            <p className={w.statValue}>{formatLineMoney(sumEst(accepted))}</p>
            <p className={w.statNote}>{accepted.length ? `${accepted.length} ready to invoice` : 'None waiting'}</p>
          </div>
          <div className={w.stat}>
            <p className={w.statLabel}>Unpaid invoices</p>
            <p className={w.statValue}>{formatLineMoney(sumInv(unpaid))}</p>
            <p className={w.statNote}>{overdue.length ? `${overdue.length} overdue` : `${unpaid.length} waiting`}</p>
          </div>
        </div>

        <div className={s.listBar}>
          <div className={w.tabs} role="tablist" aria-label="Show" style={{ margin: 0 }}>
            <button type="button" role="tab" aria-selected={tab === 'estimates'} className={`${w.tab} ${tab === 'estimates' ? w.tabOn : ''}`} onClick={() => setTab('estimates')}>
              Estimates <span className={s.count}>{data.estimates.length}</span>
            </button>
            <button type="button" role="tab" aria-selected={tab === 'invoices'} className={`${w.tab} ${tab === 'invoices' ? w.tabOn : ''}`} onClick={() => setTab('invoices')}>
              Invoices <span className={s.count}>{data.invoices.length}</span>
            </button>
          </div>
          <input type="search" className={w.searchInput} placeholder="Search by number, client or project" value={query}
            onChange={(e) => setQuery(e.target.value)} aria-label="Search estimates and invoices" />
        </div>

        {tab === 'estimates' && (
          estimates.length === 0 ? (
            <div className={s.emptyCard}>
              <p>{q ? 'No estimates match.' : 'No estimates yet.'}</p>
              {!q && <button type="button" className={`${p.btn} ${p.btnPrimary}`} onClick={() => startNew('estimate')}>Make your first estimate</button>}
            </div>
          ) : (
            <ul className={s.docList}>
              {estimates.map((est) => {
                const st = STATUS_STYLE[est.status];
                return (
                  <li key={est.id} className={s.doc}>
                    <button type="button" className={s.docMain} onClick={() => openEstimate(est)}>
                      <span className={s.docTop}>
                        <span className={s.docNumber}>{est.estimate_number}</span>
                        <span className={`${s.status} ${st.cls}`}>{st.label}</span>
                        {proposalOf(est.id) && <span className={`${s.status} ${s.stDraft}`}>With a proposal</span>}
                        {!isPhased(est.line_items) && hasRange(est.line_items) && est.status === 'accepted' && !((est as { selection?: LineSelection | null }).selection?.made ?? []).length && (
                          <span className={`${s.status} ${s.stDeclined}`}>Make the final estimate</span>
                        )}
                        {isPhased(est.line_items) && (() => {
                          // Phases (migration 062): approved phases still waiting on their estimate.
                          const sel = (est as { selection?: LineSelection | null }).selection;
                          const waiting = (sel?.phases ?? []).filter((n) => !(sel?.made ?? []).some((m) => m.phases.includes(n)));
                          return <span className={`${s.status} ${waiting.length ? s.stDeclined : s.stDraft}`}>
                            {waiting.length ? `Make estimate: ${waiting.join(', ')}` : 'Phased'}
                          </span>;
                        })()}
                        {(() => {
                          const sch = scheduledFor_('estimate', est.id);
                          return sch && <span className={`${s.status} ${sch.status === 'failed' ? s.stDeclined : s.stSent}`} title={sch.error ?? undefined}>
                            {sch.status === 'failed' ? 'Scheduled send failed' : `Sends ${formatWhen(sch.send_at)}`}
                          </span>;
                        })()}
                      </span>
                      <span className={s.docWho}>{est.client_name || 'No client'}</span>
                      <span className={s.docMeta}>{[est.title, formatDate(est.issue_date)].filter(Boolean).join(' · ')}</span>
                      {est.status === 'declined' && est.decline_reason && <span className={s.docMeta} style={{ color: '#e50586' }}>Declined{est.declined_by ? ` by ${est.declined_by}` : ''}: “{est.decline_reason}”</span>}
                    </button>
                    <span className={s.docAmount}>{isPhased(est.line_items) ? `${phasesOf(est.line_items).length} phases`
                      : hasRange(est.line_items) ? (() => { const e = rangeTotals(est.line_items, (est as { selection?: LineSelection | null }).selection ?? null); return rangeText(e.low, e.high); })()
                      : est.line_items.some(isMonthly) ? choiceTotal(est.line_items, (est as { selection?: LineSelection | null }).selection ?? null).label
                      : formatLineMoney(est.total_cents)}</span>
                    <div className={s.docActions}>
                      {est.status !== 'invoiced' && (
                        <select className={s.statusSelect} value={est.status} aria-label={`Status of ${est.estimate_number}`}
                          onChange={(e) => setStatus(est, e.target.value as EstimateStatus)}>
                          {(['draft', 'sent', 'accepted', 'declined'] as const).map((v) => <option key={v} value={v}>{STATUS_STYLE[v].label}</option>)}
                        </select>
                      )}
                      {scheduledFor_('estimate', est.id) ? (
                        <button type="button" className={`${p.btn} ${p.btnSmall}`} onClick={() => cancelScheduled(scheduledFor_('estimate', est.id)!)}>
                          {scheduledFor_('estimate', est.id)!.status === 'failed' ? 'Dismiss' : 'Cancel send'}
                        </button>
                      ) : (
                        <button type="button" className={`${p.btn} ${p.btnSmall} ${est.status === 'draft' ? p.btnPrimary : ''}`} onClick={() => startSend(est)}>
                          {est.status === 'draft' ? 'Send' : 'Send again'}
                        </button>
                      )}
                      <button type="button" className={`${p.btn} ${p.btnSmall}`} onClick={() => estimatePdf(est)}>PDF</button>
                      {proposalOf(est.id) ? (
                        <Link href={`/admin/crm/proposals/${proposalOf(est.id)!.id}/edit`} className={`${p.btn} ${p.btnSmall}`}>Open proposal</Link>
                      ) : (
                        <button type="button" className={`${p.btn} ${p.btnSmall}`} disabled={busy} onClick={() => proposalFromEstimate(est)}>Proposal</button>
                      )}
                      {est.status !== 'invoiced' && !isPhased(est.line_items) && !hasRange(est.line_items) && (
                        <button type="button" className={`${p.btn} ${p.btnSmall}`} onClick={() => invoiceFromEstimate(est)}>Invoice it</button>
                      )}
                      <button type="button" className={s.iconBtn} aria-label={`Delete ${est.estimate_number}`} title="Delete" onClick={() => remove(est)}>×</button>
                    </div>
                  </li>
                );
              })}
            </ul>
          )
        )}

        {tab === 'invoices' && scheduledInvoices.length > 0 && (
          <>
            <h2 className={s.listGroup}>Scheduled</h2>
            <ul className={s.docList} style={{ marginBottom: 18 }}>
              {scheduledInvoices.map((row) => (
                <li key={row.id} className={s.doc}>
                  <div className={s.docMain}>
                    <span className={s.docTop}>
                      <span className={s.docNumber}>{row.invoice_number ?? 'Invoice'}</span>
                      <span className={`${s.status} ${row.status === 'failed' ? s.stDeclined : s.stSent}`} title={row.error ?? undefined}>
                        {row.status === 'failed' ? 'Didn’t send' : row.status === 'sending' ? 'Sending' : `Sends ${formatWhen(row.send_at)}`}
                      </span>
                    </span>
                    <span className={s.docWho}>{(row.client_id && clientNameById.get(row.client_id)) || 'Client'}</span>
                    <span className={s.docMeta}>{row.status === 'failed' ? row.error : [row.project_name, 'not in their portal yet'].filter(Boolean).join(' · ')}</span>
                  </div>
                  <span className={s.docAmount}>{row.amount_cents != null ? formatLineMoney(row.amount_cents) : ''}</span>
                  <div className={s.docActions}>
                    {row.status !== 'sending' && (
                      <button type="button" className={`${p.btn} ${p.btnSmall}`} onClick={() => cancelScheduled(row)}>{row.status === 'failed' ? 'Dismiss' : 'Cancel'}</button>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          </>
        )}
        {tab === 'invoices' && (
          invoices.length === 0 ? (
            <div className={s.emptyCard}>
              <p>{q ? 'No invoices match.' : 'No invoices yet.'}</p>
              {!q && <button type="button" className={`${p.btn} ${p.btnPrimary}`} onClick={() => startNew('invoice')}>Make an invoice</button>}
            </div>
          ) : (
            <ul className={s.docList}>
              {invoices.map((inv) => {
                const st = invoiceState(inv);
                const client = clientNameById.get(inv.client_id) ?? '';
                return (
                  <li key={inv.id} className={s.doc}>
                    <Link href={`/admin/invoices/${inv.id}`} className={s.docMain}>
                      <span className={s.docTop}>
                        <span className={s.docNumber}>{inv.invoice_number}</span>
                        <span className={`${s.status} ${st.cls}`}>{st.label}</span>
                      </span>
                      <span className={s.docWho}>{client || 'Client'}</span>
                      <span className={s.docMeta}>{[inv.project_name, invoiceMeta(inv), inv.accepted_at && !inv.declined_at && inv.status !== 'paid' ? `accepted ${formatDate(inv.accepted_at)}` : ''].filter(Boolean).join(' · ')}</span>
                      {inv.declined_at && <span className={s.docMeta} style={{ color: '#e50586' }}>Declined: “{inv.decline_reason}”. Open it to reopen.</span>}
                    </Link>
                    <span className={s.docAmount}>{formatLineMoney(inv.amount_cents)}</span>
                    <div className={s.docActions}>
                      {dueNow(inv).kind === 'held' && (opening?.id === inv.id ? (
                        <span className={s.openBalance}>
                          <input type="date" className={p.input} aria-label="Balance due" value={opening.due}
                            onChange={(e) => setOpening({ id: inv.id, due: e.target.value })} />
                          <button type="button" className={`${p.btn} ${p.btnSmall} ${p.btnPrimary}`} disabled={busy || !opening.due} onClick={openBalance}>Open</button>
                          <button type="button" className={s.iconBtn} aria-label="Cancel" onClick={() => setOpening(null)}>×</button>
                        </span>
                      ) : (
                        <button type="button" className={`${p.btn} ${p.btnSmall} ${p.btnPrimary}`}
                          onClick={() => setOpening({ id: inv.id, due: addDays(today(), 14) })}>Open balance</button>
                      ))}
                      <button type="button" className={`${p.btn} ${p.btnSmall}`}
                        onClick={() => downloadPdf({ kind: 'invoice', number: inv.invoice_number, title: inv.project_name, total: inv.amount_cents, issue: inv.invoice_date, due: inv.due_date, status: inv.status, lines: inv.line_items ?? [], notes: inv.notes ?? null, client, clientId: inv.client_id, totalsOnly: inv.totals_only ?? false,
                          deposit: inv.deposit_cents ? { cents: inv.deposit_cents, due: inv.deposit_due_date ?? '', paidAt: inv.deposit_paid_at ?? null, balanceOpen: inv.balance_open !== false } : null })}>
                        PDF
                      </button>
                      {inv.status !== 'paid' && !inv.deposit_paid_at && (
                        <button type="button" className={s.iconBtn} aria-label={`Delete ${inv.invoice_number}`} title="Delete" onClick={() => removeInvoice(inv)}>×</button>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          )
        )}
        {tab === 'invoices' && invoices.length > 0 && <p className={s.listFoot}>The 30 most recent. Open one to record a payment, remind or reopen it; a client’s Money tab has all of theirs.</p>}
      {sending && (
        <SendDialog
          partner={sending.partner}
          number={sending.est.estimate_number}
          email={sending.email}
          note={sending.note}
          loading={sending.loading}
          when={sending.when}
          mode={sending.mode ?? 'email'}
          phone={sending.phone ?? ''}
          message={sending.message ?? ''}
          onText={textEstimate}
          onChange={(patch) => setSending((cur) => (cur ? { ...cur, ...patch } : cur))}
          onSend={sendEstimate}
          onClose={() => setSending(null)}
        />
      )}
        <Toast toast={toast} />
      </div>
    );
  }

  // ── Editor ────────────────────────────────────────────────────────────────
  const heading = editingId ? `Edit ${draft.number}` : fromEstimateId ? 'Invoice from estimate' : `New ${isInvoice ? 'invoice' : 'estimate'}`;
  const primaryLabel = isInvoice
    ? (busy ? (invoiceWhen ? 'Scheduling…' : 'Sending…') : invoiceWhen ? 'Schedule' : 'Send to client portal')
    : (busy ? 'Saving…' : editingId && linkedProposal ? 'Save payment terms' : editingId ? (dirty ? 'Save changes' : 'Saved') : 'Save estimate');
  const primaryDisabled = isInvoice
    ? !canSave || !portalId || busy || !data.ready
    : !canSave || busy || !data.ready || (!!editingId && !dirty) || (!!linkedProposal && !termsChanged);
  const blocker = items.length === 0 ? 'Add at least one item'
    : problems.length ? `Fix line ${problems[0].line}`
    : missing.length ? `${missing[0].required.name} is required`
    : emailClash ? emailClash
    : depositProblem ? depositProblem
    : planIssue ? planIssue
    : isInvoice && !portalId ? 'Pick a portal client to send it'
    : '';

  return (
    <div className={`${w.page} ${s.editorPage}`}>
      <div className={s.editorTop}>
        <button type="button" className={s.back} onClick={leaveEditor}>← All estimates &amp; invoices</button>
        {returnClient && <Link href={`/admin/crm/contacts?client=${returnClient}`} className={s.back}>Back to client</Link>}
      </div>

      <div className={w.head}>
        <div>
          <h1 className={w.title}>{heading}</h1>
          {editingEstimate && (
            <p className={w.sub}>
              <span className={`${s.status} ${STATUS_STYLE[editingEstimate.status].cls}`}>{STATUS_STYLE[editingEstimate.status].label}</span>
              {' '}Saved {formatDate(editingEstimate.updated_at)}{dirty ? ' · unsaved changes' : ''}
            </p>
          )}
          {editingEstimate && data && (() => {
            // Where it belongs: the person, their deal and the project it's filed under.
            const est = editingEstimate as typeof editingEstimate & { crm_deal_id?: string | null };
            const person = data.contacts.find((c) => c.id === est.crm_contact_id)
              ?? (est.portal_client_id ? data.contacts.find((c) => c.portal_client_id === est.portal_client_id) : undefined);
            const deal = est.crm_deal_id ? data.deals?.find((d) => d.id === est.crm_deal_id) : undefined;
            const portalId = est.portal_client_id ?? person?.portal_client_id ?? null;
            const key = (v: string | null | undefined) => (v ?? '').trim().toLowerCase();
            const project = portalId ? data.projects?.find((pr) => pr.client_id === portalId && (key(pr.name) === key(deal?.title) || key(pr.name) === key(est.title))) : undefined;
            if (!person && !deal && !project) return null;
            return (
              <p className={w.sub} style={{ marginTop: 4 }}>
                {person && <button type="button" className={s.linkBtn} onClick={() => openContact(person.id)}>{person.name || person.email}</button>}
                {deal && <>{person ? ' · deal ' : 'Deal '}<button type="button" className={s.linkBtn} onClick={() => openContact(deal.contact_id, deal.id)}>{deal.title}</button></>}
                {project && <>{' · project '}<Link href={`/admin/projects/${project.id}?tab=money`}>{project.name}</Link></>}
              </p>
            );
          })()}
          {fromEstimateId && <p className={w.sub}>The estimate will be marked Invoiced once this is sent.</p>}
          {linkedProposal && (
            <p className={s.proposalLink}>
              This is the estimate for the proposal <strong>{linkedProposal.title}</strong>. It’s rebuilt from the proposal’s pricing, so change prices there (Amend the proposal if it’s been sent).
              {' '}<Link href={`/admin/crm/proposals/${linkedProposal.id}/edit`}>Open the proposal →</Link>
              {' '}To email them only this estimate, use <strong>Send just the estimate</strong> below: they can look it over and accept it on its own.
            </p>
          )}
        </div>
        {!editingId && (
          <div className={w.tabs} role="tablist" aria-label="Document type" style={{ margin: 0 }}>
            {(['estimate', 'invoice'] as const).map((m) => (
              <button key={m} type="button" role="tab" aria-selected={draft.mode === m}
                className={`${w.tab} ${draft.mode === m ? w.tabOn : ''}`} onClick={() => switchMode(m)}>
                {m === 'estimate' ? 'Estimate' : 'Invoice'}
              </button>
            ))}
          </div>
        )}
      </div>

      <div className={s.layout}>
        <div className={s.steps}>
          <section className={s.step}>
            <StepHead n={1} title="Who’s it for?"
              hint={isInvoice ? 'Invoices go to a client with a portal login, where they pay by card.' : 'A portal client, a contact, or just type a name.'} />
            <ClientPicker data={data} value={draft.client} name={draft.clientName}
              onPick={pickClient}
              onType={(name) => setDraft((d) => ({ ...d, client: '', clientName: name }))} />
            {isInvoice && draft.clientName && !portalId && (
              <p className={s.warn}>{draft.clientName} has no portal login, so this can only be downloaded as a PDF.</p>
            )}
          </section>

          <section className={s.step}>
            <StepHead n={2} title="Details" />
            <div className={s.fields}>
              <ProjectField
                projects={projectsOf(draft.client)}
                deals={dealsOf(draft.client)}
                value={draft.title}
                other={projectOther}
                onOther={setProjectOther}
                onChange={(title) => set('title', title)}
              />
              <label>
                <span className={p.label}>{isInvoice ? 'Invoice number' : 'Estimate number'}</span>
                <input className={p.input} value={draft.number} onChange={(e) => set('number', e.target.value)}
                  placeholder={isInvoice ? 'INV-001' : 'Given when saved'} readOnly={!isInvoice} />
              </label>
              <label>
                <span className={p.label}>Date</span>
                <input type="date" className={p.input} value={draft.issueDate} onChange={(e) => set('issueDate', e.target.value)} />
              </label>
              <label>
                <span className={p.label}>{isInvoice ? (isDepositOn(draft) ? 'Balance due' : 'Due') : 'Good until'}</span>
                <input type="date" className={p.input} value={draft.dueDate} onChange={(e) => set('dueDate', e.target.value)} />
              </label>
            </div>
            <div className={s.quickDates}>
              {(isInvoice ? [['On receipt', 0], ['7 days', 7], ['14 days', 14], ['30 days', 30]] as const : [['14 days', 14], ['30 days', 30], ['60 days', 60]] as const).map(([label, days]) => (
                <button key={label} type="button" className={`${s.chip} ${draft.dueDate === addDays(draft.issueDate, days) ? s.chipOn : ''}`}
                  onClick={() => set('dueDate', addDays(draft.issueDate, days))}>{label}</button>
              ))}
            </div>
            {isInvoice && (
              <DepositFields draft={draft} total={total} depositCents={depositCents} problem={depositProblem}
                onChange={(patch) => setDraft((d) => ({ ...d, ...patch }))} />
            )}
            {!isInvoice && !isPhased(items) && !hasRange(items) && (
              <EstimateDeposit value={draft.estDeposit ?? ''} total={total} linked={!!linkedProposal}
                onChange={(v) => setDraft((d) => ({ ...d, estDeposit: v, estPlan: null }))}
                plan={draft.estPlan ?? null} planIssue={planIssue}
                onPlan={(plan) => setDraft((d) => ({ ...d, estPlan: plan, ...(plan ? { estDeposit: '' } : {}) }))}
                offer={!!draft.estOfferPlan} onOffer={(on) => setDraft((d) => ({ ...d, estOfferPlan: on }))}
                canOffer={!splitTotals(items).monthly}
                // Pay over time needs one fixed total: no options, extras or monthly lines.
                canPlan={!tiersOf(items).length && !hasChoices(items) && !splitTotals(items).monthly}
                options={tiersOf(items).map((t) => ({ name: t, total: tierTotal(items, t) }))} />
            )}
          </section>

          <section className={s.step}>
            <StepHead n={3} title="Items" hint="Choose from your price list. Need something that isn’t on it? Add a custom item." />
            {!isInvoice && (
              <div className={s.partnerBox}>
                <label className={s.switchRow}>
                  <span className={s.switchText}>
                    <strong>Subcontractor pricing</strong>
                    <small>Agency partner prices on every price list item that has one; partner-only services show in the price list. Lines you’ve priced by hand don’t change.</small>
                  </span>
                  <input type="checkbox" role="switch" className={s.switch} checked={!!draft.partnerPricing} onChange={(e) => setPartnerPricing(e.target.checked)} />
                </label>
                <label className={s.switchRow}>
                  <span className={s.switchText}>
                    <strong>Nonprofit discount</strong>
                    <small>Its own line above the total, from Thrive’s service fees only (never rush fees, ad spend, printing, subscriptions, domains or third-party costs). Care plans and retainers get a monthly discount line of their own; other monthly services aren’t discounted. On by itself for contacts marked Nonprofit.</small>
                  </span>
                  <input type="checkbox" role="switch" className={s.switch} checked={!!draft.nonprofitOn} onChange={(e) => setDiscounts({ nonprofitOn: e.target.checked })} />
                </label>
                {draft.nonprofitOn && (
                  <label className={s.npPercent}>
                    <span>Discount</span>
                    <input className={p.input} inputMode="decimal" value={draft.nonprofitPercent || String(npDefault)} aria-label="Nonprofit discount %"
                      onChange={(e) => set('nonprofitPercent', e.target.value)}
                      onBlur={(e) => setDiscounts({ nonprofitPercent: e.target.value })} />
                    <span>%{npPercent !== npDefault ? ` (default ${npDefault}%)` : ''}</span>
                  </label>
                )}
                {draft.partnerPricing && draft.nonprofitOn && (() => {
                  const c = withDiscounts(items, draft, npPercent).conflict;
                  if (!c) return null;
                  return (
                    <div className={s.discountClash} role="status">
                      <strong>Both discounts are on, and they don’t stack.</strong>
                      <span>Partner pricing comes to {formatLineMoney(c.partner)}; the nonprofit discount to {formatLineMoney(c.nonprofit)}. {c.chosen ? 'You chose:' : 'Using the lower one:'}</span>
                      <div className={s.quickDates} role="radiogroup" aria-label="Which discount">
                        {(['partner', 'nonprofit'] as const).map((k) => (
                          <button key={k} type="button" role="radio" aria-checked={c.pick === k} className={`${s.chip} ${c.pick === k ? s.chipOn : ''}`}
                            onClick={() => setDiscounts({ discountChoice: k })}>
                            {k === 'partner' ? `Partner pricing · ${formatLineMoney(c.partner)}` : `Nonprofit discount · ${formatLineMoney(c.nonprofit)}`}
                          </button>
                        ))}
                        {c.chosen && <button type="button" className={s.linkBtn} onClick={() => setDiscounts({ discountChoice: null })}>Use the lower one</button>}
                      </div>
                    </div>
                  );
                })()}
                {draft.partnerPricing && (<>
                  <label className={s.switchRow}>
                    <span className={s.switchText}>
                      <strong>Show the standard price</strong>
                      <small>Partner lines say “Standard $650 · Partner $450” on the estimate.</small>
                    </span>
                    <input type="checkbox" role="switch" className={s.switch} checked={draft.showStandard !== false} onChange={(e) => set('showStandard', e.target.checked)} />
                  </label>
                  <div className={s.partnerSocial}>
                    {(priceMode === 'tiers' ? tierNames : [null]).map((t) => {
                      const has = draft.social?.some((c) => c.tier === t);
                      return (
                        <button key={t ?? 'all'} type="button" className={`${p.btn} ${p.btnSmall}`} onClick={() => setSocialFor({ tier: t })}>
                          {has ? 'Edit' : '+'} Partner – Social media management{t ? ` · ${t}` : ''}
                        </button>
                      );
                    })}
                  </div>
                </>)}
              </div>
            )}

            {!isInvoice && (
              <>
                <div className={s.modes} role="tablist" aria-label="How the prices are laid out">
                  {(['list', 'tiers', 'phases'] as const).map((m) => (
                    <button key={m} type="button" role="tab" aria-selected={priceMode === m} className={`${s.mode} ${priceMode === m ? s.modeOn : ''}`} onClick={() => switchPriceMode(m)}>
                      {m === 'list' ? 'List' : m === 'tiers' ? 'Tiers' : 'Phases'}
                    </button>
                  ))}
                </div>
                <p className={s.tierHint} style={{ margin: '0 0 12px' }}>
                  {priceMode === 'list' ? 'One price for everything. Tick Optional on a line for add-ons the client can choose.'
                    : priceMode === 'tiers' ? 'The client picks one option when they accept. Items in “Included in every option” are part of all of them. The total shows the first option until they choose.'
                    : 'Each phase has its own items, subtotal and payment terms — no grand total. The client approves phases, and you get a text to make the estimate for them.'}
                </p>
              </>
            )}
            {blocks.length === 0 && !textOpen && (isInvoice || priceMode === 'list') ? (
              <div className={s.itemsEmpty}>
                <button type="button" className={`${p.btn} ${p.btnPrimary} ${s.bigBtn}`} disabled={!catalog} onClick={() => addTo(null, 'list')}
                  title={catalog ? undefined : 'Run migration 047 to use the price list'}>
                  Choose from price list
                </button>
                {!customOpen && <button type="button" className={s.textLink} onClick={() => addTo(null, 'custom')}>or add a custom item</button>}
              </div>
            ) : (
              <>
                {isInvoice || priceMode === 'list' ? (
                  <>
                    <ItemRows blocks={blocks} catalog={catalog} onRemove={removeBlock} onQty={setBlockQty} onToggleDescription={toggleDescription} onDescribe={describeBlock} onPrice={priceBlock}
                      onOptional={isInvoice ? undefined : toggleOptional} />
                    <div className={s.itemsTools}>
                      <button type="button" className={`${p.btn} ${p.btnPrimary}`} disabled={!catalog} onClick={() => addTo(null, 'list')}
                        title={catalog ? undefined : 'Run migration 047 to use the price list'}>
                        + Add from price list
                      </button>
                      {!customOpen && <button type="button" className={p.btn} onClick={() => addTo(null, 'custom')}>+ Custom item</button>}
                    </div>
                  </>
                ) : (
                  <>
                    {groups.map((g, n) => {
                      const mine = blocks.filter((b) => b.item && inGroup(g, b.item));
                      const lines = mine.map((b) => b.item!);
                      const terms = phaseList.find((x) => x.name === g.name)?.terms ?? '';
                      const sharedLines = items.filter((it) => !it.tier && !it.optional);
                      const sumText = g.kind === 'tier' ? (lines.length || sharedLines.length ? tierLabel(items, g.name) : '—')
                        : g.kind === 'phase' ? (lines.length ? (() => { const ph = phasesOf(items).find((x) => x.name === g.name); return ph ? amountText(ph.oneTime, ph.monthly) : '—'; })() : '—')
                        : lines.length ? amountText(lines.filter((it) => !it.optional && !isMonthly(it)).reduce((a, it) => a + it.amount_cents, 0), lines.filter((it) => !it.optional && isMonthly(it)).reduce((a, it) => a + it.amount_cents, 0)) : '—';
                      const isTarget = customOpen && target?.kind === g.kind && target.name === g.name;
                      return (
                        <div key={`${g.kind}:${g.name}`} className={s.group}
                          // Options are colour-coded as on the client's paper (Option 1 magenta, 2 orange, 3 blue…).
                          style={g.kind === 'tier' ? { borderLeft: `6px solid ${tierColor(n - 1).bg}` } : g.kind === 'shared' && priceMode === 'tiers' ? { borderLeft: '6px solid #0a0a0a' } : undefined}>
                          <div className={s.groupHead}>
                            <span className={s.groupKicker} style={g.kind === 'tier' ? { color: tierColor(n - 1).bg === '#0cf574' ? '#0a0a0a' : tierColor(n - 1).bg } : g.kind === 'shared' ? { color: '#0a0a0a' } : undefined}>{g.kind === 'shared' ? 'In every option' : g.kind === 'tier' ? `Option ${n}` : g.kind === 'phase' ? `Phase ${n + 1}` : 'Not in a phase'}</span>
                            {g.kind === 'shared' ? <strong className={s.groupName}>Included in every option</strong>
                              : g.kind === 'loose' ? <strong className={s.groupName}>Move these into a phase</strong>
                              : <NameField value={g.name} onCommit={(v) => renameGroup(g, v)} />}
                            <strong className={s.groupTotal}>{sumText}</strong>
                            {(g.kind === 'tier' || g.kind === 'phase') && (
                              <button type="button" className={s.iconBtn} aria-label={`Remove ${g.name}`} title="Remove" onClick={() => removeGroup(g)}>×</button>
                            )}
                          </div>
                          {g.kind === 'phase' && (
                            <div className={s.groupTerms}>
                              <input className={p.input} value={phaseList.find((x) => x.name === g.name)?.timeline ?? ''} placeholder="Timeline, e.g. 4–6 weeks or Dec–Feb"
                                aria-label={`Timeline for ${g.name}`} onChange={(e) => setPhaseTimeline(g.name, e.target.value.replace(/[|\r\n]+/g, ' '))} />
                              <input className={p.input} value={terms} placeholder="Payment terms, e.g. 50% to start · 50% on delivery"
                                aria-label={`Payment terms for ${g.name}`} onChange={(e) => setPhaseTerms(g.name, e.target.value.replace(/[|\r\n]+/g, ' '))} />
                              <div className={s.quickDates}>
                                {PHASE_TERMS.map((t) => (
                                  <button key={t} type="button" className={`${s.chip} ${terms === t ? s.chipOn : ''}`} onClick={() => setPhaseTerms(g.name, t)}>{t}</button>
                                ))}
                              </div>
                            </div>
                          )}
                          {mine.length > 0
                            ? <ItemRows blocks={mine} catalog={catalog} onRemove={removeBlock} onQty={setBlockQty} onToggleDescription={toggleDescription} onDescribe={describeBlock} onPrice={priceBlock}
                                onOptional={priceMode === 'tiers' ? toggleOptional : undefined}
                                move={{ groups: groups.filter((x) => x.kind !== 'loose'), current: g, label: groupLabel, onMove: moveBlock }} />
                            : <p className={s.groupEmpty}>{g.kind === 'shared' ? 'Nothing yet — add what every option includes, or leave it empty.' : 'No items yet.'}</p>}
                          {isTarget && customForm}
                          {g.kind !== 'loose' && (
                            <div className={s.itemsTools} style={{ marginTop: 0 }}>
                              <button type="button" className={`${p.btn} ${p.btnPrimary} ${p.btnSmall}`} disabled={!catalog} onClick={() => addTo(g, 'list')}
                                title={catalog ? undefined : 'Run migration 047 to use the price list'}>+ From price list</button>
                              {!isTarget && <button type="button" className={`${p.btn} ${p.btnSmall}`} onClick={() => addTo(g, 'custom')}>+ Custom item</button>}
                            </div>
                          )}
                        </div>
                      );
                    })}
                    <div className={s.phaseAdd} style={priceMode === 'tiers' ? { gridTemplateColumns: '1fr auto' } : undefined}>
                      <input className={p.input} value={groupDraft.name} placeholder={priceMode === 'tiers' ? 'New tier, e.g. Custom store' : 'New phase, e.g. Discovery'}
                        onChange={(e) => setGroupDraft((d) => ({ ...d, name: e.target.value }))}
                        onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addGroup(); } }} />
                      {priceMode === 'phases' && (
                        <input className={p.input} value={groupDraft.terms} placeholder="Payment terms (optional)"
                          onChange={(e) => setGroupDraft((d) => ({ ...d, terms: e.target.value }))}
                          onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addGroup(); } }} />
                      )}
                      <button type="button" className={p.btn} disabled={!groupDraft.name.trim()} onClick={addGroup}>{priceMode === 'tiers' ? 'Add tier' : 'Add phase'}</button>
                    </div>
                  </>
                )}
              </>
            )}

            {problems.length > 0 && (
              <div className={s.problems}>
                {problems.map((pr) => <p key={pr.line}>Line {pr.line}: {pr.message}</p>)}
                {!textOpen && <button type="button" className={s.textLink} onClick={() => setTextOpen(true)}>Fix it in the text</button>}
              </div>
            )}

            {customOpen && !(target && groups.some((g) => g.kind === target.kind && g.name === target.name)) && customForm}

            {textOpen && (
              <div className={s.textEditor}>
                <div className={s.customHead}>
                  <strong>Edit as text</strong>
                  <div style={{ display: 'flex', gap: 6 }}>
                    <button type="button" className={`${p.btn} ${p.btnSmall}`} aria-expanded={tipsOpen} onClick={() => setTipsOpen((v) => !v)}>
                      {tipsOpen ? 'Hide tips' : 'Tips'}
                    </button>
                    <button type="button" className={`${p.btn} ${p.btnSmall}`} onClick={() => setTextOpen(false)}>Done</button>
                  </div>
                </div>
                {tipsOpen && (
                  <ul className={s.tips}>
                    <li><code>Item | description | $price</code>, one per line</li>
                    <li><code>| 3h @ $100</code> multiplies; <code>| 3h | $300</code> is a flat price with the hours shown</li>
                    <li>A line starting with <code>-</code> adds to the description above</li>
                    <li><code>Included</code> for $0, <code>-$100</code> for a discount</li>
                    <li><code># Website</code> starts a group, for the category totals</li>
                    <li>A description ending in <code>/mo</code> is monthly; starting it with <code>~</code> hides it from the client</li>
                    <li>Pasting from a spreadsheet works too</li>
                  </ul>
                )}
                <textarea aria-label="Items as text" className={`${p.textarea} ${s.items}`} value={draft.text} spellCheck={false}
                  onChange={(e) => set('text', e.target.value)} onBlur={() => { const next = withDiscountLines(draft.text); if (next !== draft.text) set('text', next); }} placeholder={EXAMPLE} />
              </div>
            )}

            {missing.length > 0 && (
              <div className={s.required} role="alert">
                {missing.map(({ item, required }) => (
                  <p key={required.id}>
                    {required.name} is required with {item.name}.
                    <button type="button" onClick={() => {
                      // Back into the same tier or phase as the item that needs it.
                      const owner = items.find((it) => it.name.replace(/\s*\(x\d+\)/i, '').toLowerCase() === item.name.toLowerCase());
                      insertItems([{ item: required, qty: 1 }], (owner && groups.find((g) => g.kind !== 'loose' && inGroup(g, owner))) ?? null);
                    }}>Add it back</button>
                  </p>
                ))}
              </div>
            )}
            {covered.length > 0 && (
              <div className={s.discountClash} role="alert">
                {covered.map((i) => (
                  <span key={i}>
                    A website retainer already includes the Basic care plan, so {items[i].name}{items[i].tier ? ` (${items[i].tier})` : ''} would be charged twice.{' '}
                    <button type="button" className={s.linkBtn} onClick={() => { const b = blocks.filter((x) => x.item)[i]; if (b) removeBlock(b); }}>Remove {items[i].name}</button>
                  </span>
                ))}
              </div>
            )}
            {emailClash && <div className={s.required} role="alert"><p>Nonprofit email setup replaces Domain + email setup. Remove one of them.</p></div>}
            {suggestions.length > 0 && (
              <div className={s.suggested}>
                <span className={s.suggestedLabel}>Suggested add-ons</span>
                <div className={s.suggestedList}>
                  {suggestions.map((sg) => (
                    <button key={sg.id} type="button" className={s.suggestedChip} onClick={() => insertItems([{ item: sg, qty: 1 }], priceMode === 'phases' ? groups[0] ?? null : null)}>
                      + {sg.name} · {priceLabel(sg)}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </section>

          <section className={s.step}>
            <StepHead n={4} title="Finish" />
            <label className={s.switchRow}>
              <span className={s.switchText}>
                <strong>Totals only</strong>
                <small>The client’s PDF shows each category’s subtotal and the total, not every line. You always see every line here.</small>
              </span>
              <input type="checkbox" role="switch" className={s.switch} checked={draft.totalsOnly} onChange={(e) => set('totalsOnly', e.target.checked)} />
            </label>
            <label style={{ display: 'block', marginTop: 16 }}>
              <span className={p.label}>Notes (optional)</span>
              <textarea className={p.textarea} rows={3} value={draft.notes} onChange={(e) => set('notes', e.target.value)}
                placeholder={isInvoice ? 'Payment terms, thank-you note…' : 'What’s not included, timeline, next steps…'} />
            </label>
            {isInvoice && !editingId && (
              <div style={{ display: 'grid', gap: 6, marginTop: 16 }}>
                <span className={p.label}>When it goes to their portal</span>
                <SendLater when={invoiceWhen} onChange={setInvoiceWhen} disabled={busy} />
                {invoiceWhen && <span className={w.muted} style={{ fontSize: 12.5 }}>The invoice is created at that time, so they can’t see it before then. It waits under Scheduled on the Invoices tab, where you can cancel it.</span>}
              </div>
            )}
            {fromPhases && !editingId && (
              <p className={s.phaseFrom}>From {fromPhases.estimate_number}: {fromPhases.phases.join(', ')}. Saving files it under the same deal and marks those phases as estimated.</p>
            )}
            {editingEstimate && isPhased(editingEstimate.line_items) && (
              <PhaseMaker est={editingEstimate} disabled={dirty || busy} onMake={(phases, end) => estimateFromPhases(editingEstimate, phases, end)} />
            )}
            {editingEstimate && !isPhased(editingEstimate.line_items) && hasRange(editingEstimate.line_items) && (
              <FinalMaker est={editingEstimate} disabled={dirty || busy} onMake={(end) => estimateFromRange(editingEstimate, end)} />
            )}
            {editingEstimate && editingEstimate.pay_over_time_requested_at && !editingEstimate.invoice_id && !planOf(editingEstimate.payment_plan) && (
              <PlanSetup est={editingEstimate} disabled={dirty || busy} onSend={(plan) => sendPlan(editingEstimate, plan)} />
            )}
            {editingEstimate && (
              <div className={s.finishLinks}>
                {linkedProposal ? (
                  <Link href={`/admin/crm/proposals/${linkedProposal.id}/edit`} className={`${p.btn} ${p.btnSmall}`}>Open the proposal</Link>
                ) : (
                  <button type="button" className={`${p.btn} ${p.btnSmall}`} disabled={dirty || busy} title={dirty ? 'Save your changes first' : undefined}
                    onClick={() => proposalFromEstimate(editingEstimate)}>Turn into proposal</button>
                )}
                {editingEstimate.access_token && editingEstimate.status !== 'draft' && (
                  <button type="button" className={`${p.btn} ${p.btnSmall}`}
                    title="The link to their estimate page — paste it into a text if the email's link didn't work"
                    onClick={() => {
                      const url = `${window.location.origin}/e/${editingEstimate.id}?t=${editingEstimate.access_token}`;
                      navigator.clipboard.writeText(url).then(() => show('Client link copied — paste it into a text or email.'), () => window.prompt('Copy the client link:', url));
                    }}>Copy client link</button>
                )}
                {editingEstimate.status !== 'invoiced' && <>
                  {!isPhased(editingEstimate.line_items) && !hasRange(editingEstimate.line_items) && !planOf(editingEstimate.payment_plan) && !editingEstimate.pay_over_time_requested_at && (
                  <button type="button" className={`${p.btn} ${p.btnSmall}`} disabled={dirty} title={dirty ? 'Save your changes first' : undefined}
                    onClick={() => invoiceFromEstimate(editingEstimate)}>Turn into invoice</button>
                  )}
                  <button type="button" className={`${p.btn} ${p.btnSmall} ${p.btnDanger}`} onClick={() => remove(editingEstimate)}>Delete estimate</button>
                </>}
              </div>
            )}
          </section>
        </div>

        <aside className={s.previewCol}>
          <Preview draft={draft} items={items} total={total} depositCents={depositCents} />
        </aside>
      </div>

      <div className={s.bar}>
        <div className={s.barTotal}>
          <span className={s.barLabel}>{isInvoice ? 'Total due' : tiersOf(items).length ? 'Options' : split.monthly && split.oneTime ? 'One-time + monthly' : 'Estimate total'}</span>
          <span className={s.barValue}>
            {/* Tiers: the client picks one, so there's no single total. */}
            {!isInvoice && tiersOf(items).length ? `${tiersOf(items).length} option${tiersOf(items).length === 1 ? '' : 's'}`
              : isInvoice || !split.monthly ? formatLineMoney(total) : amountText(split.oneTime, split.monthly)}
          </span>
          <span className={s.barMeta}>{blocker || `${items.length} item${items.length === 1 ? '' : 's'}${depositCents ? ` · ${formatLineMoney(depositCents)} deposit first` : ''}${isInvoice && split.monthly ? ` · first month of ${formatLineMoney(split.monthly)}/month included` : ''}`}</span>
        </div>
        <div className={s.barActions}>
          <button type="button" className={`${p.btn} ${s.previewBtn}`} onClick={() => setPreviewOpen(true)}>Preview</button>
          <button type="button" className={p.btn} disabled={!canSave} onClick={draftPdf}>PDF</button>
          {!isInvoice && editingEstimate && !dirty ? (
            <button type="button" className={`${p.btn} ${p.btnPrimary}`} onClick={() => startSend(editingEstimate)}>
              {linkedProposal ? 'Send just the estimate' : editingEstimate.status === 'draft' ? 'Send to client' : 'Send again'}
            </button>
          ) : (
            <button type="button" className={`${p.btn} ${p.btnPrimary}`} disabled={primaryDisabled}
              onClick={isInvoice ? addToPortal : saveEstimate}>{primaryLabel}</button>
          )}
        </div>
      </div>

      {previewOpen && (
        <div className={s.sheet} role="dialog" aria-modal="true" aria-label="Preview">
          <div className={s.sheetHead}>
            <strong>Preview</strong>
            <button type="button" className={`${p.btn} ${p.btnSmall}`} onClick={() => setPreviewOpen(false)}>Done</button>
          </div>
          <Preview draft={draft} items={items} total={total} depositCents={depositCents} />
        </div>
      )}
      {sending && (
        <SendDialog
          partner={sending.partner}
          number={sending.est.estimate_number}
          email={sending.email}
          note={sending.note}
          loading={sending.loading}
          when={sending.when}
          mode={sending.mode ?? 'email'}
          phone={sending.phone ?? ''}
          message={sending.message ?? ''}
          onText={textEstimate}
          onChange={(patch) => setSending((cur) => (cur ? { ...cur, ...patch } : cur))}
          onSend={sendEstimate}
          onClose={() => setSending(null)}
        />
      )}
      {drawer && catalog && <PriceListDrawer catalog={catalog} partner={!isInvoice && !!draft.partnerPricing} lines={lineNames} retainer={items.some((it) => isRetainer(it.name) && (target?.kind !== 'tier' || !it.tier || it.tier === target.name))} nonprofit={nonprofitClient} onInsert={insertItems} onClose={() => setDrawer(false)} />}
      {socialFor && (
        <SocialDialog tier={socialFor.tier} rates={partnerRates}
          initial={draft.social?.find((c) => c.tier === socialFor.tier) ?? null}
          onSave={saveSocial} onClose={() => setSocialFor(null)} />
      )}
      <div className={s.toastLift}><Toast toast={toast} /></div>
    </div>
  );
}

/** The items as rows, grouped by category: quantity for per-unit price list items, and remove. */
function ItemRows({ blocks, catalog, onRemove, onQty, onToggleDescription, onDescribe, onPrice, onOptional, move }: {
  blocks: LineBlock[]; catalog: Catalog | null;
  onRemove: (b: LineBlock) => void; onQty: (b: LineBlock, item: PriceItem, qty: number) => void;
  onToggleDescription: (b: LineBlock) => void;
  /** Out-of-scope work: its description, typed on the row. */
  onDescribe: (b: LineBlock, text: string) => void;
  /** A price typed on the row. */
  onPrice: (b: LineBlock, cents: number) => void;
  /** Estimates (migration 061): the Optional tick (an extra the client can add). */
  onOptional?: (b: LineBlock) => void;
  /** In a tier or phase card: move the line to another one. */
  move?: { groups: Group[]; current: Group; label: (g: Group) => string; onMove: (b: LineBlock, g: Group) => void };
}) {
  const valid = blocks.filter((b): b is LineBlock & { item: LineItem } => b.item !== null);
  const names = valid.map((b) => b.item.name);
  const present = catalog ? names.map((n) => itemForLine(catalog.items, n)).filter((i): i is PriceItem => !!i) : [];
  /** "Required with Mobile App (MVP)" when another item on the list needs this one. */
  const requiredBy = (item: PriceItem | undefined) => {
    if (!catalog || !item) return '';
    const rule = catalog.rules.find((r) => r.rule_type === 'requires' && r.related_item_id === item.id && present.some((x) => x.id === r.item_id));
    return rule ? catalog.items.find((i) => i.id === rule.item_id)?.name ?? '' : '';
  };
  const groups = categoryTotals(valid.map((b) => b.item));
  const headed = valid.some((b) => b.item.category?.trim());
  return (
    <div className={s.rows}>
      {groups.map((g) => (
        <div key={g.category} className={s.rowGroup}>
          {headed && (
            <div className={s.rowGroupHead}>
              <span>{g.category}</span>
              {/* With tiers or extras a category's sum would mix options: the Tiers box has the totals. */}
              {!move && !hasChoices(valid.map((b) => b.item)) && <span>{amountText(g.oneTime, g.monthly)}</span>}
            </div>
          )}
          {valid.filter((b) => (b.item.category?.trim() || 'Other') === g.category).map((b) => {
            const cat = catalog ? itemForLine(catalog.items, b.item.name) : undefined;
            const qty = Number(b.item.name.match(/\(x(\d+)\)/i)?.[1] ?? 1);
            const lockedBy = requiredBy(cat);
            const optional = !!b.item.optional;
            const name = b.item.name.replace(/\s*\(x\d+\)/i, '').replace(/\s*\(optional\)\s*$/i, '');
            return (
              <div key={b.start} className={s.itemRow}>
                <div className={s.itemRowMain}>
                  <span className={s.itemRowName}>
                    {name}
                    {optional && <span className={s.badgeOptional}>Optional</span>}
                    {b.item.range && <span className={s.badgeTier}>{b.item.range === 'low' ? 'Low end' : 'High end'}</span>}
                    {!cat && <span className={s.badgeCustom}>Custom</span>}
                    {b.item.percent ? <span className={s.badgePercent}>{b.item.percent}% off</span> : null}
                  </span>
                  {isScopeWork(b.item) ? (
                    <label className={s.workDesc}>
                      <span>What’s the work? <em>Required — always on the client’s paper</em></span>
                      <input className={`${p.input} ${needsWorkDescription(b.item) ? s.workDescMissing : ''}`}
                        value={needsWorkDescription(b.item) ? '' : b.item.description.replace(/\s*\/\s*mo(nth)?\.?\s*$/i, '')}
                        placeholder="e.g. Extra admin report for ticket sales, not in the original scope"
                        onChange={(e) => onDescribe(b, e.target.value)} />
                    </label>
                  ) : b.item.description.replace(/\s*\/\s*mo(nth)?\.?\s*$/i, '') && (
                    <>
                      <span className={`${s.itemRowDesc} ${b.item.hide_description ? s.descHidden : ''}`}>
                        {b.item.description.replace(/\s*\/\s*mo(nth)?\.?\s*$/i, '')}
                      </span>
                      <label className={s.descSwitch}>
                        <input type="checkbox" role="switch" className={s.switchSm} checked={!b.item.hide_description}
                          onChange={() => onToggleDescription(b)} />
                        {b.item.hide_description ? 'Description hidden from client' : 'Show description'}
                      </label>
                    </>
                  )}
                  {lockedBy && <span className={s.itemRowLock}>Required with {lockedBy}</span>}
                  {(move || onOptional) && !b.item.percent && (
                    <span className={s.choiceControls}>
                      {move && move.groups.length > 1 && (
                        <select className={s.tierSelect} value={`${move.current.kind}:${move.current.name}`} aria-label={`Move ${name}`}
                          onChange={(e) => { const g = move.groups.find((x) => `${x.kind}:${x.name}` === e.target.value); if (g) move.onMove(b, g); }}>
                          {move.current.kind === 'loose' && <option value="loose:">Move to a phase…</option>}
                          {move.groups.map((g) => (
                            <option key={`${g.kind}:${g.name}`} value={`${g.kind}:${g.name}`}>
                              {g.kind === move.current.kind && g.name === move.current.name ? 'In' : 'Move to'}: {move.label(g)}
                            </option>
                          ))}
                        </select>
                      )}
                      {onOptional && (
                        <label className={s.optionalTick}>
                          <input type="checkbox" checked={optional} onChange={() => onOptional(b)} />
                          Optional
                        </label>
                      )}
                    </span>
                  )}
                </div>
                {cat?.unit && cat.price_type !== 'hourly' ? (
                  <div className={s.stepper} role="group" aria-label={`How many ${cat.unit}s`}>
                    <button type="button" aria-label="One fewer" disabled={qty <= 1} onClick={() => onQty(b, cat, qty - 1)}>−</button>
                    <span>{qty}</span>
                    <button type="button" aria-label="One more" onClick={() => onQty(b, cat, qty + 1)}>+</button>
                  </div>
                ) : <span />}
                {/* Any plain price can be typed over (hourly lines, % discounts and credits keep theirs). */}
                {!b.item.percent && b.item.rate_cents === null && b.item.amount_cents >= 0 ? (
                  <PriceInput cents={b.item.amount_cents} monthly={isMonthly(b.item)} label={`Price of ${name}`} onCommit={(c) => onPrice(b, c)} />
                ) : (
                  <span className={s.itemRowAmount}>
                    {lineAmount(b.item)}
                  </span>
                )}
                <button type="button" className={s.iconBtn} aria-label={`Remove ${name}`} disabled={!!lockedBy}
                  title={lockedBy ? `Required with ${lockedBy}` : 'Remove'} onClick={() => onRemove(b)}>×</button>
              </div>
            );
          })}
        </div>
      ))}
    </div>
  );
}

/** A row's price, typed in dollars; saved on Enter or when you click away. */
function PriceInput({ cents, monthly, label, onCommit }: { cents: number; monthly: boolean; label: string; onCommit: (cents: number) => void }) {
  const shown = (c: number) => (c % 100 ? (c / 100).toFixed(2) : String(c / 100));
  const [v, setV] = useState(shown(cents));
  const [focused, setFocused] = useState(false);
  const commit = () => {
    setFocused(false);
    const d = Number.parseFloat(v.replace(/[^\d.]/g, ''));
    if (!Number.isFinite(d) || d < 0) { setV(shown(cents)); return; }
    onCommit(Math.round(d * 100));
  };
  return (
    <label className={s.priceEdit} title="Type a price">
      <span aria-hidden>$</span>
      <input inputMode="decimal" aria-label={label} value={focused ? v : shown(cents)}
        onFocus={(e) => { setV(shown(cents)); setFocused(true); e.target.select(); }}
        onChange={(e) => setV(e.target.value.replace(/[^\d.,]/g, ''))}
        onBlur={commit}
        onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); if (e.key === 'Escape') { setV(shown(cents)); setFocused(false); (e.target as HTMLInputElement).blur(); } }} />
      {monthly && <span aria-hidden>/month</span>}
    </label>
  );
}

/** One-tap payment terms for a phase. */
const PHASE_TERMS = ['Due upfront', '50% to start · 50% on delivery', 'Due on completion', 'Monthly'];

/**
 * A saved phased estimate (migration 062): which phases the client approved,
 * which already have an estimate, and "Make estimate" from the ticked ones.
 */
/**
 * An estimate's payment terms (migration 064): a deposit to start. When the
 * client accepts, the invoice asks for just that; the rest stays locked until
 * you open the balance. A proposal's estimate follows the proposal's deposit.
 */
function EstimateDeposit({ value, total, linked, onChange, options = [], plan, planIssue, onPlan, canPlan, offer, onOffer, canOffer }: {
  value: string; total: number; linked: boolean; onChange: (v: string) => void;
  /** Pay over time on request (migration 082). */
  offer: boolean; onOffer: (on: boolean) => void; canOffer: boolean;
  /** Tiers: the deposit depends on the option they pick. */
  options?: { name: string; total: number }[];
  /** Pay over time (migration 069). */
  plan: PlanPayment[] | null; planIssue: string | null; onPlan: (plan: PlanPayment[] | null) => void; canPlan: boolean;
}) {
  const n = Number.parseFloat(value);
  const on = !plan && n > 0 && n < 100;
  const preset = ['', '25', '50'];
  return (
    <div style={{ display: 'grid', gap: 6, marginTop: 16 }}>
      <span className={p.label}>Payment terms</span>
      <div className={s.quickDates}>
        {preset.map((v) => (
          <button key={v || 'full'} type="button" className={`${s.chip} ${!plan && (value === v || (!v && !on)) ? s.chipOn : ''}`}
            onClick={() => onChange(v)}>{v ? `${v}% deposit` : 'Invoice in full'}</button>
        ))}
        <input className={p.input} style={{ width: 110 }} inputMode="decimal" aria-label="Deposit percent" placeholder="Other %"
          value={plan || preset.includes(value) ? '' : value} onChange={(e) => onChange(e.target.value.replace(/[^\d.]/g, '').slice(0, 5))} />
        {canPlan && (
          <button type="button" className={`${s.chip} ${plan ? s.chipOn : ''}`} onClick={() => onPlan(plan ?? evenPlan(total, 3))}>Pay over time</button>
        )}
      </div>
      {plan ? (
        <div style={{ display: 'grid', gap: 8, marginTop: 4 }}>
          <PlanRows plan={plan} total={total} onPlan={onPlan} />
          <span style={{ fontSize: 12.5, color: planIssue ? '#e50586' : undefined }} className={planIssue ? undefined : w.muted}>
            {planIssue ?? `Adds up to ${formatLineMoney(total)}. When they accept, payment 1 is invoiced in their portal (paying it wins the deal and starts the work); each of the others comes due on its date, with reminders.`}
          </span>
        </div>
      ) : (
        <span className={w.muted} style={{ fontSize: 12.5 }}>
          {on && options.length ? `When they accept, the invoice asks for ${n}% of the option they pick now — ${options.map((o) => `${o.name} ${formatLineMoney(Math.round((o.total * n) / 100))}`).join(' · ')} — and the rest stays locked until you open the balance.`
            : on ? `When they accept, the invoice asks for ${n}% now (${formatLineMoney(Math.round((total * n) / 100))}); the rest stays locked until you open the balance.`
            : 'When they accept, the whole project total is invoiced.'}
        </span>
      )}
      {!plan && canOffer && (
        <label className={s.switchRow} style={{ marginTop: 6 }}>
          <span className={s.switchText}>
            <strong>Offer pay over time</strong>
            <small>When they accept, they choose Pay now (the terms above) or Pay over time. Pay over time makes no invoice yet: you’re texted and emailed, set up their plan here, and the invoice goes out from the Finish step.</small>
          </span>
          <input type="checkbox" role="switch" className={s.switch} checked={offer} onChange={(e) => onOffer(e.target.checked)} />
        </label>
      )}
      {linked && <span className={w.muted} style={{ fontSize: 12.5 }}>This estimate belongs to a proposal: saving these terms updates the proposal’s deposit too.</span>}
    </div>
  );
}

/** A payment plan's rows: each payment's amount and when it's due, Split evenly and + Add a payment (069). */
function PlanRows({ plan, total, onPlan, after = 'after they accept' }: { plan: PlanPayment[]; total: number; onPlan: (plan: PlanPayment[]) => void; after?: string }) {
  const setRow = (i: number, patch: Partial<PlanPayment>) => onPlan(plan.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  return (
    <>
          {plan.map((r, i) => (
            <div key={i} style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
              <span style={{ fontWeight: 700, minWidth: 82 }}>Payment {i + 1}</span>
              <input className={p.input} style={{ width: 110 }} inputMode="decimal" aria-label={`Payment ${i + 1} amount`}
                value={r.cents ? String(r.cents / 100) : ''} placeholder="$"
                onChange={(e) => { const d = Number.parseFloat(e.target.value.replace(/[^\d.]/g, '')); setRow(i, { cents: Number.isFinite(d) ? Math.round(d * 100) : 0 }); }} />
              {i === 0 ? (
                <span className={w.muted}>{after === 'after they accept' ? 'when they accept' : 'when the invoice is sent'}</span>
              ) : (
                <select className={p.input} style={{ width: 'auto' }} aria-label={`Payment ${i + 1} due`} value={r.days}
                  onChange={(e) => setRow(i, { days: Number(e.target.value) })}>
                  {[...new Set([...PLAN_DAYS, r.days])].sort((a, b) => a - b).filter((d) => d > 0).map((d) => (
                    <option key={d} value={d}>{whenText(d).replace('after you accept', after)}</option>
                  ))}
                </select>
              )}
              {plan.length > 2 && (
                <button type="button" className={`${p.btn} ${p.btnSmall}`} aria-label={`Remove payment ${i + 1}`} onClick={() => onPlan(plan.filter((_, j) => j !== i))}>×</button>
              )}
            </div>
          ))}
          <div className={s.quickDates}>
            <span className={w.muted} style={{ alignSelf: 'center' }}>Split evenly:</span>
            {[2, 3, 4, 6].map((k) => (
              <button key={k} type="button" className={s.chip} onClick={() => onPlan(evenPlan(total, k))}>{k}</button>
            ))}
            {plan.length < MAX_PAYMENTS && (
              <button type="button" className={s.chip} onClick={() => onPlan([...plan, { cents: 0, days: (plan[plan.length - 1]?.days ?? 0) + 30 }])}>+ Add a payment</button>
            )}
          </div>
    </>
  );
}

/**
 * Pay over time on request (migration 082): they accepted and chose Pay over
 * time. Set the payments and send the invoice (payment 1 due now, the rest
 * counted from today).
 */
function PlanSetup({ est, disabled, onSend }: { est: Estimate; disabled: boolean; onSend: (plan: PlanPayment[]) => void }) {
  const total = est.total_cents;
  const [plan, setPlan] = useState<PlanPayment[]>(() => evenPlan(total, 3));
  const issue = planProblem(plan, total);
  const sel = (est as { selection?: LineSelection | null }).selection ?? null;
  return (
    <div className={s.partnerBox} style={{ marginTop: 16 }}>
      <strong>They asked to pay over time</strong>
      <span className={w.muted} style={{ fontSize: 13 }}>
        {est.accepted_by || est.client_name || 'They'} accepted{est.pay_over_time_requested_at ? ` on ${new Date(est.pay_over_time_requested_at).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}` : ''}{sel?.tier ? ` (${sel.tier})` : ''} for {formatLineMoney(total)} and chose Pay over time. Nothing has been invoiced. Set the payments, then send the invoice: payment 1 is due now and wins the deal; each of the others comes due on its date, counted from today.
      </span>
      <div style={{ display: 'grid', gap: 8 }}>
        <PlanRows plan={plan} total={total} onPlan={setPlan} after="after the invoice is sent" />
      </div>
      <span style={{ fontSize: 12.5, color: issue ? '#e50586' : undefined }} className={issue ? undefined : w.muted}>
        {issue ?? `Adds up to ${formatLineMoney(total)}.`}
      </span>
      <div>
        <button type="button" className={`${p.btn} ${p.btnPrimary}`} disabled={disabled || !!issue} title={disabled ? 'Save your changes first' : undefined}
          onClick={() => onSend(plan)}>Send the invoice with this plan</button>
      </div>
    </div>
  );
}

/** Due dates offered for payments 2+, in days after they accept. */
const PLAN_DAYS = [14, 30, 45, 60, 90, 120, 150, 180, 270, 365];

/** Low end / High end: where the final estimate starts from (price ranges, migration 063). */
function EndPick({ end, onEnd }: { end: 'low' | 'high'; onEnd: (end: 'low' | 'high') => void }) {
  return (
    <div className={s.quickDates} role="group" aria-label="Start from">
      <span className={s.tierHint} style={{ alignSelf: 'center' }}>Start from:</span>
      {(['low', 'high'] as const).map((e) => (
        <button key={e} type="button" className={`${s.chip} ${end === e ? s.chipOn : ''}`} onClick={() => onEnd(e)}>{e === 'low' ? 'Low end' : 'High end'}</button>
      ))}
    </div>
  );
}

/**
 * A saved estimate with a price range and no phases (migration 063): the
 * client accepts a range; the final estimate starts from its low or high end.
 */
function FinalMaker({ est, disabled, onMake }: { est: Estimate; disabled: boolean; onMake: (end: 'low' | 'high') => void }) {
  const sel = ((est as { selection?: LineSelection | null }).selection ?? null);
  const [end, setEnd] = useState<'low' | 'high'>('low');
  const ends = rangeTotals(est.line_items, sel);
  const made = sel?.made ?? [];
  const accepted = (est as { accepted_by?: string | null }).accepted_by;
  return (
    <div className={s.tierBar} style={{ marginTop: 16 }}>
      <div className={s.tierBarHead}>
        <strong>Make the final estimate</strong>
        <span className={s.tierHint}>
          {est.status === 'accepted' ? `${accepted ?? 'The client'} accepted the range ${rangeText(ends.low, ends.high)}${sel?.tier ? ` (${sel.tier})` : ''}.` : `Price range ${rangeText(ends.low, ends.high)}.`}
          {' '}The final estimate starts with that end’s items (and everything in both) — adjust it, save and send.
          {made.length ? ` Made so far: ${made.map((m) => m.estimate_number).join(', ')}.` : ''}
        </span>
      </div>
      <EndPick end={end} onEnd={setEnd} />
      <div>
        <button type="button" className={`${p.btn} ${p.btnPrimary}`} disabled={disabled}
          title={disabled ? 'Save your changes first' : undefined} onClick={() => onMake(end)}>
          Make the final estimate ({end === 'low' ? 'low end' : 'high end'}: {amountText(ends[end].oneTime, ends[end].monthly)})
        </button>
      </div>
    </div>
  );
}

function PhaseMaker({ est, disabled, onMake }: { est: Estimate; disabled: boolean; onMake: (phases: string[], end: 'low' | 'high') => void }) {
  const [end, setEnd] = useState<'low' | 'high'>('low');
  const sel = ((est as { selection?: LineSelection | null }).selection ?? null);
  const approved = sel?.phases ?? [];
  const made = sel?.made ?? [];
  const madeFor = (name: string) => made.find((m) => m.phases.includes(name));
  const phases = phasesOf(est.line_items);
  const [picked, setPicked] = useState<string[]>(() => {
    const open = approved.filter((n) => !madeFor(n));
    return open.length ? [open[0]] : [];
  });
  return (
    <div className={s.tierBar} style={{ marginTop: 16 }}>
      <div className={s.tierBarHead}>
        <strong>Make an estimate from phases</strong>
        <span className={s.tierHint}>
          {approved.length
            ? `${(est as { accepted_by?: string | null }).accepted_by ?? 'The client'} approved ${approved.join(', ')}. Tick the phases to estimate now — the new estimate has just their items, with the payment terms in its notes.`
            : 'Not approved yet. You can still make an estimate from any phase.'}
        </span>
      </div>
      <ul className={s.phaseList}>
        {phases.map((ph, i) => {
          const m = madeFor(ph.name);
          return (
            <li key={ph.name}>
              <label className={s.phasePick}>
                <input type="checkbox" checked={picked.includes(ph.name)}
                  onChange={(e) => setPicked((cur) => phases.map((x) => x.name).filter((n) => (n === ph.name ? e.target.checked : cur.includes(n))))} />
                <span>Phase {i + 1}: {ph.name}{ph.timeline ? ` · ${ph.timeline}` : ''}</span>
                {approved.includes(ph.name) && <span className={s.badgeTier}>Approved</span>}
                {m && <span className={s.badgeCustom}>{m.estimate_number} made</span>}
                <strong>{ph.range ? rangeText(ph.range.low, ph.range.high) : amountText(ph.oneTime, ph.monthly)}</strong>
              </label>
              {ph.terms && <span className={s.tierHint}>Payment terms: {ph.terms}</span>}
            </li>
          );
        })}
      </ul>
      {phases.some((ph) => ph.range && picked.includes(ph.name)) && <EndPick end={end} onEnd={setEnd} />}
      <div>
        <button type="button" className={`${p.btn} ${p.btnPrimary}`} disabled={disabled || !picked.length}
          title={disabled ? 'Save your changes first' : undefined} onClick={() => onMake(picked, end)}>
          Make estimate{picked.length ? ` from ${picked.length === 1 ? picked[0] : `${picked.length} phases`}` : ''}
        </button>
      </div>
    </div>
  );
}

type PriceMode = 'list' | 'tiers' | 'phases';
/** A card of items: what every option includes, one tier, one phase, or items not in a phase yet. */
type Group = { kind: 'shared' | 'tier' | 'phase' | 'loose'; name: string };

/** A tier's or phase's name, saved when you leave the box (so typing doesn't reshuffle the cards). */
function NameField({ value, onCommit }: { value: string; onCommit: (v: string) => void }) {
  const [v, setV] = useState(value);
  useEffect(() => { setV(value); }, [value]);
  return (
    <input className={s.groupNameInput} value={v} aria-label="Name" onChange={(e) => setV(e.target.value)}
      onBlur={() => { if (v.trim() && v !== value) onCommit(v); else setV(value); }}
      onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); (e.target as HTMLInputElement).blur(); } }} />
  );
}

/**
 * Project: a dropdown of the client's portal projects (an invoice filed under
 * a project's name joins that project's deal), or a typed name for anyone
 * else and for "Something else…".
 */
function ProjectField({ projects, deals, value, other, onOther, onChange }: {
  projects: ProjectRow[]; deals: DealRow[]; value: string; other: boolean;
  onOther: (v: boolean) => void; onChange: (title: string) => void;
}) {
  const choices = projects.length + deals.length;
  const known = projects.some((pr) => pr.name === value) || deals.some((d) => d.title === value);
  const typing = choices === 0 || other || (value.trim() !== '' && !known);
  const active = projects.filter((pr) => !pr.archived);
  const finished = projects.filter((pr) => pr.archived);
  return (
    <label className={s.wide}>
      <span className={p.label}>Project</span>
      {choices > 0 && (
        <select className={p.select} value={typing ? '__other' : value}
          onChange={(e) => {
            if (e.target.value === '__other') { onOther(true); onChange(''); return; }
            onOther(false);
            onChange(e.target.value);
          }}>
          <option value="">Choose a project…</option>
          {active.length > 0 && (
            <optgroup label="Projects">
              {active.map((pr) => <option key={pr.id} value={pr.name}>{pr.name}</option>)}
            </optgroup>
          )}
          {deals.length > 0 && (
            <optgroup label="Deals on your pipeline">
              {deals.map((d) => <option key={d.id} value={d.title}>{d.title}</option>)}
            </optgroup>
          )}
          {finished.length > 0 && (
            <optgroup label="Finished">
              {finished.map((pr) => <option key={pr.id} value={pr.name}>{pr.name}</option>)}
            </optgroup>
          )}
          <option value="__other">Something else…</option>
        </select>
      )}
      {typing && (
        <input className={p.input} style={choices ? { marginTop: 8 } : undefined} value={value} autoFocus={other && !value}
          onChange={(e) => onChange(e.target.value)} placeholder={choices ? 'Name it' : 'Website redesign'} />
      )}
    </label>
  );
}

const isDepositOn = (d: Draft) => d.mode === 'invoice' && !!d.depositOn;

/** The deposit in cents: a percent of the total, or a dollar amount. */
function depositFor(d: Draft, total: number): number {
  const v = Number.parseFloat((d.depositValue ?? '').replace(/[$,%\s]/g, ''));
  if (!Number.isFinite(v) || v <= 0) return 0;
  return d.depositMode === 'amount' ? Math.round(v * 100) : Math.round((total * Math.min(v, 100)) / 100);
}

/** Invoices: "Ask for a deposit first" — amount, its date, and what happens to the rest. */
function DepositFields({ draft, total, depositCents, problem, onChange }: {
  draft: Draft; total: number; depositCents: number; problem: string; onChange: (patch: Partial<Draft>) => void;
}) {
  const on = !!draft.depositOn;
  return (
    <div className={s.deposit}>
      <label className={s.switchRow}>
        <span className={s.switchText}>
          <strong>Ask for a deposit first</strong>
          <small>The client pays the deposit now. The rest stays locked in their portal until you open it.</small>
        </span>
        <input type="checkbox" role="switch" className={s.switch} checked={on} onChange={(e) => onChange({ depositOn: e.target.checked })} />
      </label>
      {on && (
        <div className={s.depositFields}>
          <div className={s.quickDates}>
            {['25', '50'].map((pct) => (
              <button key={pct} type="button" className={`${s.chip} ${draft.depositMode !== 'amount' && draft.depositValue === pct ? s.chipOn : ''}`}
                onClick={() => onChange({ depositMode: 'percent', depositValue: pct })}>{pct}%</button>
            ))}
            <span className={s.depositAmount}>
              <input className={p.input} inputMode="decimal" aria-label="Deposit amount" value={draft.depositValue ?? ''}
                onChange={(e) => onChange({ depositValue: e.target.value })} />
              <select className={p.select} aria-label="Percent or dollars" value={draft.depositMode ?? 'percent'}
                onChange={(e) => onChange({ depositMode: e.target.value as 'percent' | 'amount' })}>
                <option value="percent">%</option>
                <option value="amount">$</option>
              </select>
            </span>
          </div>
          <label>
            <span className={p.label}>Deposit due</span>
            <input type="date" className={p.input} value={draft.depositDue ?? ''} onChange={(e) => onChange({ depositDue: e.target.value })} />
          </label>
          <div className={s.quickDates}>
            {([['On receipt', 0], ['7 days', 7], ['14 days', 14]] as const).map(([label, days]) => (
              <button key={label} type="button" className={`${s.chip} ${draft.depositDue === addDays(draft.issueDate, days) ? s.chipOn : ''}`}
                onClick={() => onChange({ depositDue: addDays(draft.issueDate, days) })}>{label}</button>
            ))}
          </div>
          {total > 0 && !problem && (
            <p className={s.depositSum}>
              <strong>{formatLineMoney(depositCents)}</strong> deposit now · <strong>{formatLineMoney(total - depositCents)}</strong> when you open the balance
            </p>
          )}
          {problem && total > 0 && <p className={s.warn}>{problem}</p>}
        </div>
      )}
    </div>
  );
}

/** The text message for an estimate: their name, what it's for, the total (and what it was), the link. */
function estimateTextMessage(r: { name: string; link: string; total: string; was: string | null; title: string; partner?: boolean; options?: string | null }): string {
  const name = (r.name || '').trim();
  // "Mr. Strong" stays whole; otherwise their first name.
  const greet = /^(mr|mrs|ms|miss|dr)\.?\s/i.test(name) ? name : name.split(/\s+/)[0] || 'there';
  // A subcontract job: pricing for their proposal, accepted once their client chooses.
  if (r.partner) return `Hi ${greet}, here’s my ${r.was ? 'updated ' : ''}pricing${r.title ? ` for ${r.title}` : ''} to use in your proposal${r.options ? ` (${r.options})` : `: ${r.total}`}. Nothing to accept yet. Once your client decides, accept the option they picked here: ${r.link}\n\nLauren, Thrive Creative Studios`;
  if (r.options) return `Hi ${greet}, here’s your ${r.was ? 'updated ' : ''}estimate${r.title ? ` for ${r.title}` : ''} with your options (${r.options}). You can compare them and accept one here: ${r.link}\n\nLauren, Thrive Creative Studios`;
  return `Hi ${greet}, here’s your ${r.was ? 'updated ' : ''}estimate${r.title ? ` for ${r.title}` : ''}: ${r.total}${r.was ? ` (it was ${r.was})` : ''}. You can look it over and accept it here: ${r.link}\n\nLauren, Thrive Creative Studios`;
}

/** "Send estimate": by email (the PDF attached) or by text from Google Voice. */
function SendDialog({ number, email, note, loading, when, mode, phone, message, partner, onChange, onSend, onText, onClose }: {
  number: string; email: string; note: string; loading: boolean; when: string | null; partner?: boolean;
  mode: 'email' | 'text'; phone: string; message: string;
  onChange: (patch: { email?: string; note?: string; when?: string | null; mode?: 'email' | 'text'; phone?: string; message?: string }) => void;
  onSend: () => void; onText: () => void; onClose: () => void;
}) {
  const valid = /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email.trim());
  const phoneOk = phone.replace(/\D/g, '').length >= 10;
  return (
    <div className={s.drawerBackdrop} style={{ alignItems: 'center', justifyContent: 'center', padding: 16 }}
      onMouseDown={(e) => { if (e.target === e.currentTarget && !loading) onClose(); }}>
      <div className={s.sendDialog} role="dialog" aria-modal="true" aria-labelledby="send-title">
        <h2 id="send-title" className={s.drawerTitle}>Send {number}</h2>
        <div className={s.quickDates} role="radiogroup" aria-label="Send by">
          {(['email', 'text'] as const).map((m) => (
            <button key={m} type="button" role="radio" aria-checked={mode === m} className={`${s.chip} ${mode === m ? s.chipOn : ''}`}
              onClick={() => onChange({ mode: m, ...(m === 'text' ? { when: null } : {}) })}>{m === 'email' ? 'Email' : 'Text'}</button>
          ))}
        </div>
        {mode === 'email' ? (<>
          <p className={s.stepHint}>{partner
            ? 'Partner pricing (a subcontract job): the email gives them your prices to put in their proposal, with the PDF attached, and says there’s nothing to accept until their client picks an option. It’s marked Sent and logged on their timeline.'
            : 'They get a short email with the estimate attached as a PDF. It’s marked Sent and logged on their timeline.'}</p>
          <label>
            <span className={p.label}>To</span>
            <input className={p.input} type="email" value={email} placeholder={loading ? 'Looking up their email…' : 'name@business.com'}
              onChange={(e) => onChange({ email: e.target.value })} autoFocus />
          </label>
          <label>
            <span className={p.label}>Note (optional)</span>
            <textarea className={p.textarea} rows={3} value={note} placeholder="A line from you, e.g. Let me know if you have any questions."
              onChange={(e) => onChange({ note: e.target.value })} />
          </label>
          <SendLater when={when} onChange={(v) => onChange({ when: v })} disabled={loading} />
        </>) : (<>
          <p className={s.stepHint}>From your Google Voice number: this copies the message (with their private link) and opens Google Voice on their number. Paste and send it there. It’s marked Sent and logged on their timeline.</p>
          <label>
            <span className={p.label}>Their mobile</span>
            <input className={p.input} type="tel" value={phone} placeholder={loading ? 'Looking up their number…' : '(214) 555-0123'}
              onChange={(e) => onChange({ phone: e.target.value })} autoFocus />
          </label>
          <label>
            <span className={p.label}>Message</span>
            <textarea className={p.textarea} rows={6} value={message} onChange={(e) => onChange({ message: e.target.value })} />
          </label>
        </>)}
        <div className={s.sendActions}>
          <button type="button" className={p.btn} onClick={onClose} disabled={loading}>Cancel</button>
          {mode === 'email' ? (
            <button type="button" className={`${p.btn} ${p.btnPrimary}`} disabled={!valid || loading} onClick={onSend}>
              {loading ? (when ? 'Scheduling…' : 'Sending…') : when ? 'Schedule' : 'Send estimate'}
            </button>
          ) : (
            <button type="button" className={`${p.btn} ${p.btnPrimary}`} disabled={!phoneOk || !message.trim() || loading} onClick={onText}>
              {loading ? 'Opening…' : 'Copy & open Google Voice'}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

function StepHead({ n, title, hint }: { n: number; title: string; hint?: string }) {
  return (
    <div className={s.stepHead}>
      <span className={s.stepNum} aria-hidden="true">{n}</span>
      <div>
        <h2 className={s.stepTitle}>{title}</h2>
        {hint && <p className={s.stepHint}>{hint}</p>}
      </div>
    </div>
  );
}

/**
 * One box for who it's for: type to search portal clients and contacts, pick
 * one to link it (portal clients can be invoiced), or keep the typed name.
 */
function ClientPicker({ data, value, name, onPick, onType }: {
  data: BillingData; value: string; name: string;
  onPick: (key: string, name: string) => void; onType: (name: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const blurTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const q = name.trim().toLowerCase();
  const linked = value !== '';
  const portal = data.clients
    .filter((c) => !q || clientLabel(c).toLowerCase().includes(q) || c.full_name.toLowerCase().includes(q))
    .slice(0, 6)
    .map((c) => ({ key: `p:${c.id}`, label: clientLabel(c), sub: c.company_name && c.full_name ? c.full_name : 'Portal client', group: 'Portal clients', name: clientLabel(c) }));
  const contacts = data.contacts
    .filter((c) => !c.portal_client_id)
    .filter((c) => q && `${c.name} ${c.company ?? ''} ${c.email ?? ''}`.toLowerCase().includes(q))
    .slice(0, 6)
    .map((c) => ({ key: `c:${c.id}`, label: contactLabel(c), sub: c.email ?? 'Contact', group: 'Contacts', name: c.company || c.name }));
  const options = [...portal, ...contacts];

  function choose(i: number) {
    const o = options[i];
    if (!o) return;
    onPick(o.key, o.name);
    setOpen(false);
  }

  const linkedLabel = value.startsWith('p:') ? 'Portal client' : value.startsWith('c:')
    ? (data.contacts.find((c) => c.id === value.slice(2))?.portal_client_id ? 'Contact with a portal login' : 'CRM contact')
    : '';

  return (
    <div className={s.picker}>
      <input
        className={`${p.input} ${s.pickerInput}`}
        value={name}
        placeholder="Search clients or type a name"
        role="combobox"
        aria-expanded={open && !linked && options.length > 0}
        aria-controls="client-options"
        aria-autocomplete="list"
        aria-label="Client"
        onFocus={() => { if (blurTimer.current) clearTimeout(blurTimer.current); setOpen(true); setActive(0); }}
        onBlur={() => { blurTimer.current = setTimeout(() => setOpen(false), 120); }}
        onChange={(e) => { onType(e.target.value); setOpen(true); setActive(0); }}
        onKeyDown={(e) => {
          if (!open || linked) return;
          if (e.key === 'ArrowDown') { e.preventDefault(); setActive((a) => Math.min(a + 1, options.length - 1)); }
          else if (e.key === 'ArrowUp') { e.preventDefault(); setActive((a) => Math.max(a - 1, 0)); }
          else if (e.key === 'Enter' && options.length) { e.preventDefault(); choose(active); }
          else if (e.key === 'Escape') setOpen(false);
        }}
      />
      {linked && (
        <span className={s.linked}>
          {linkedLabel}
          <button type="button" aria-label="Unlink client" onClick={() => onType(name)}>×</button>
        </span>
      )}
      {open && !linked && options.length > 0 && (
        <ul id="client-options" role="listbox" className={s.pickerList}>
          {options.map((o, i) => (
            <Fragment key={o.key}>
              {(i === 0 || options[i - 1].group !== o.group) && <li className={s.pickerGroup} aria-hidden="true">{o.group}</li>}
              <li role="option" aria-selected={i === active} className={`${s.pickerOption} ${i === active ? s.pickerOptionOn : ''}`}
                onMouseDown={(e) => { e.preventDefault(); choose(i); }} onMouseEnter={() => setActive(i)}>
                <strong>{o.label}</strong>
                <span>{o.sub}</span>
              </li>
            </Fragment>
          ))}
          {q && <li className={s.pickerHint} aria-hidden="true">Or keep “{name.trim()}” as a typed name</li>}
        </ul>
      )}
    </div>
  );
}

function Preview({ draft, items, total, depositCents }: { draft: Draft; items: LineItem[]; total: number; depositCents: number }) {
  // Partner pricing (079): "Standard $650 · Partner $450" under a partner line, unless hidden.
  const ref = (it: LineItem) => (draft.showStandard !== false ? standardNote(it) : null);
  const isInvoice = draft.mode === 'invoice';
  const groups = categoryTotals(items);
  const grouped = items.some((it) => it.category);
  const split = splitTotals(items);
  const showHours = items.some((it) => it.hours !== null);
  return (
    <section className={s.paper} aria-label="Preview">
      <div className={s.paperHead}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/new-thrive/logo.png" alt="Thrive Creative Studios" className={s.paperLogo} />
        <h2 className={s.paperKind}>{isInvoice ? 'Invoice' : 'Estimate'}</h2>
      </div>

      <div className={s.paperMeta}>
        <div>
          {draft.clientName && <><span className={s.paperLabel}>{isInvoice ? 'Billed to' : 'Prepared for'}</span><strong style={{ fontSize: 15 }}>{draft.clientName}</strong></>}
          {draft.title && <div style={{ marginTop: 8 }}><span className={s.paperLabel}>Project</span>{draft.title}</div>}
        </div>
        <div className={s.paperMetaRight}>
          <span className={s.paperLabel}>{isInvoice ? 'Invoice' : 'Estimate'}</span>{draft.number || (isInvoice ? '—' : 'On save')}
          <div style={{ marginTop: 6 }}><span className={s.paperLabel}>Date</span>{formatDate(draft.issueDate)}</div>
          {draft.dueDate && <div style={{ marginTop: 6 }}><span className={s.paperLabel}>{isInvoice ? 'Due' : 'Good until'}</span>{formatDate(draft.dueDate)}</div>}
        </div>
      </div>

      {draft.totalsOnly && items.length > 0 && (
        <p className={s.paperFlag}>Totals only: categories with two or more items show as one subtotal. The client doesn’t see what’s in grey.</p>
      )}
      {/* Options, as the client sees them (Dec 2026): the side-by-side comparison first, then the breakdown. */}
      {!isInvoice && !isPhased(items) && tiersOf(items).length > 0 && (() => {
        const m = tierMatrix(items);
        const cell = (c: (typeof m.rows)[number]['cells'][number], plus = false) => (
          <>{matrixCellText(c, plus)}{c?.note ? <small>{c.note}</small> : null}</>
        );
        return (
          <div className={s.matrixWrap}>
            <p className={s.matrixTitle}>Compare and choose an option</p>
            <div className={s.matrixScroll}>
              <table className={s.matrix}>
                <thead>
                  <tr>
                    <th className={s.matrixCorner}>What’s included</th>
                    {m.tiers.map((t) => (
                      <th key={t.tier} style={{ background: t.color.bg, color: t.color.fg }}>
                        <small>Option {t.n + 1}</small><strong>{t.tier}</strong><span>{tierLabel(items, t.tier)}</span>
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {m.rows.map((r, i) => (
                    <tr key={i}>
                      <th>{r.label}</th>
                      {r.cells.map((c, n) => <td key={n} style={{ borderLeft: `3px solid ${m.tiers[n].color.bg}` }} className={c ? undefined : s.matrixNone}>{cell(c)}</td>)}
                    </tr>
                  ))}
                  <tr className={s.matrixTotal}>
                    <th>Total</th>
                    {m.tiers.map((t) => <td key={t.tier} style={{ background: t.color.bg, color: t.color.fg }}>{tierLabel(items, t.tier)}</td>)}
                  </tr>
                  {m.addOns.length > 0 && (
                    <tr className={s.matrixSection}><th colSpan={m.tiers.length + 1}>Optional add-ons <small>— not in the totals above</small></th></tr>
                  )}
                  {m.addOns.map((r, i) => (
                    <tr key={`a${i}`}>
                      <th>{r.label}</th>
                      {r.cells.map((c, n) => <td key={n} style={{ borderLeft: `3px solid ${m.tiers[n].color.bg}` }} className={c ? undefined : s.matrixNone}>{cell(c, true)}</td>)}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className={s.matrixTitle} style={{ marginTop: 18 }}>The breakdown</p>
          </div>
        );
      })()}
      <table className={s.table}>
        <thead>
          <tr>
            <th>Description</th>
            {showHours && <th className={s.num}>Hours</th>}
            <th className={s.num}>Amount</th>
          </tr>
        </thead>
        <tbody>
          {items.length === 0 ? (
            <tr><td colSpan={showHours ? 3 : 2} className={s.paperEmpty}>Your items show here as you add them.</td></tr>
          ) : !isInvoice && isPhased(items) ? (
            // Phases (migration 062), as the client sees them: each phase, its lines, its subtotal and terms.
            phasesOf(items).map((ph, n) => (
              <Fragment key={ph.name}>
                <tr className={s.catRow}><td colSpan={showHours ? 3 : 2}>Phase {n + 1}: {ph.name}{ph.timeline ? ` · ${ph.timeline}` : ''}{ph.terms ? ` · ${ph.terms}` : ''}</td></tr>
                {items.filter((it) => it.phase === ph.name).map((it, i) => (
                  <tr key={`${ph.name}-${i}`}>
                    <td>
                      <div className={s.lineName}>{it.name}</div>
                    {ref(it) && <div className={s.lineRef}>{ref(it)}</div>}
                      {it.description && <div className={`${s.lineDesc} ${it.hide_description ? s.dimmed : ''}`}>{it.description.replace(/\s*\/\s*mo(nth)?\.?\s*$/i, '')}</div>}
                    </td>
                    {showHours && <td className={s.num}>{it.hours ?? ''}</td>}
                    <td className={s.num} style={{ fontWeight: 700 }}>{lineAmount(it)}</td>
                  </tr>
                ))}
                <tr>
                  <td colSpan={showHours ? 2 : 1}><div className={s.lineName}>Phase {n + 1} total</div></td>
                  <td className={s.num} style={{ fontWeight: 800 }}>{amountText(ph.oneTime, ph.monthly)}</td>
                </tr>
              </Fragment>
            ))
          ) : !isInvoice && hasChoices(items) ? (() => {
            // Tiers and extras, as the client sees them (Dec 2026): what every option includes,
            // a colour band per option with its total, its lines and add-ons, then extras for any option.
            const sec = tierSections(items);
            const cols = showHours ? 3 : 2;
            const line = (it: LineItem, i: number, tint: string) => (
              <tr key={`${it.name}-${i}`}>
                <td style={{ boxShadow: `inset 4px 0 0 ${tint}`, paddingLeft: 14 }}>
                  <div className={s.lineName}>{it.name}{it.optional ? ' (optional)' : ''}</div>
                  {ref(it) && <div className={s.lineRef}>{ref(it)}</div>}
                  {it.description && (
                    <div className={`${s.lineDesc} ${it.hide_description ? s.dimmed : ''}`}>{it.description.replace(/\s*\/\s*mo(nth)?\.?\s*$/i, '')}</div>
                  )}
                </td>
                {showHours && <td className={s.num}>{it.hours ?? ''}</td>}
                <td className={s.num} style={{ fontWeight: 700 }}>
                  {lineAmount(it)}
                </td>
              </tr>
            );
            const band = (key: string, label: string, amount: string, c: { bg: string; fg: string }, sub = false) => (
              <tr key={key}>
                <td colSpan={cols - 1} style={{ background: sub ? '#fff' : c.bg, color: sub ? c.bg : c.fg, fontWeight: 700, fontSize: sub ? 12.5 : 14, borderTop: sub ? `2px dashed ${c.bg}` : undefined, paddingTop: sub ? 8 : 10, paddingBottom: sub ? 8 : 10 }}>{label}</td>
                <td className={s.num} style={{ background: sub ? '#fff' : c.bg, color: sub ? c.bg : c.fg, fontWeight: 800, borderTop: sub ? `2px dashed ${c.bg}` : undefined }}>{amount}</td>
              </tr>
            );
            const BLACK = { bg: '#0a0a0a', fg: '#fff' };
            return (
              <>
                {sec.shared.length > 0 && band('shared', sec.options.length ? 'Included in every option' : 'Included', '', BLACK)}
                {sec.shared.map((it, i) => line(it, i, BLACK.bg))}
                {sec.options.map((o) => (
                  <Fragment key={o.tier}>
                    {band(`t-${o.tier}`, `Option ${o.n + 1}: ${o.tier}`, tierLabel(items, o.tier), o.color)}
                    {o.rows.map((it, i) => line(it, i, o.color.bg))}
                    {o.extras.length > 0 && band(`x-${o.tier}`, `Add-ons for ${o.tier}`, '', o.color, true)}
                    {o.extras.map((it, i) => line(it, i, o.color.bg))}
                  </Fragment>
                ))}
                {sec.sharedExtras.length > 0 && band('extras', 'Optional extras — the client can tick these', '', BLACK, true)}
                {sec.sharedExtras.map((it, i) => line(it, i, '#d9d9d9'))}
              </>
            );
          })() : groups.flatMap((g) => {
            // The nonprofit discount is never folded into a subtotal (clientRows): it's a group of its own here.
            const np = g.items.filter((it) => NONPROFIT_LINE.test(it.name));
            if (!np.length || np.length === g.items.length) return [{ ...g, np: np.length > 0 }];
            const rest = g.items.filter((it) => !NONPROFIT_LINE.test(it.name));
            return [{ ...g, items: rest, ...splitTotals(rest), np: false }, { ...g, category: `${g.category}-np`, items: np, np: true }];
          }).map((g) => {
            // What the client sees with Totals only: a category with two or more
            // lines collapses to its subtotal; a lone or uncategorised line keeps its name.
            const collapsed = draft.totalsOnly && !g.np && g.items.length > 1 && g.items.some((it) => it.category?.trim());
            return (
            <Fragment key={g.category}>
              {(collapsed || (grouped && !g.np && !draft.totalsOnly && g.items.some((it) => it.category?.trim()))) && (
                <tr className={s.catRow}>
                  <td colSpan={showHours ? 2 : 1}>{g.category}</td>
                  <td className={s.num}>{amountText(g.oneTime, g.monthly)}</td>
                </tr>
              )}
              {g.items.map((it, i) => (
                <tr key={i} className={collapsed ? s.dimmed : undefined}>
                  <td>
                    <div className={s.lineName}>{it.name}</div>
                    {ref(it) && <div className={s.lineRef}>{ref(it)}</div>}
                    {it.description && (
                      <div className={`${s.lineDesc} ${it.hide_description ? s.dimmed : ''}`}>{it.description.replace(/\s*\/\s*mo(nth)?\.?\s*$/i, '')}</div>
                    )}
                  </td>
                  {showHours && <td className={s.num}>{it.hours ?? ''}</td>}
                  <td className={s.num} style={{ fontWeight: 700 }}>
                    {lineAmount(it)}
                  </td>
                </tr>
              ))}
            </Fragment>
            );
          })}
        </tbody>
      </table>

      {!isInvoice && isPhased(items) ? (
        <p className={s.paperNotes}>{PHASES_NOTE}</p>
      ) : !isInvoice && tiersOf(items).length > 0 ? (
        // Tiers: no total until the client picks an option.
        <p className={s.paperNotes}>{TIERS_NOTE}</p>
      ) : !isInvoice && split.monthly ? (
        <>
          {split.oneTime !== 0 && (
            <div className={s.total}>
              <span className={s.totalLabel}>One-time total</span>
              <span className={s.totalValue}>{formatLineMoney(split.oneTime)}</span>
            </div>
          )}
          <div className={s.total}>
            <span className={s.totalLabel}>Monthly</span>
            <span className={s.totalValue}>{formatLineMoney(split.monthly)}/month</span>
          </div>
        </>
      ) : (
        <div className={s.total}>
          <span className={s.totalLabel}>{isInvoice ? 'Total due' : hasChoices(items) ? `Estimate total${tiersOf(items)[0] ? ` — ${tiersOf(items)[0]}` : ''}, no extras` : 'Estimate total'}</span>
          <span className={s.totalValue}>{formatLineMoney(total)}</span>
        </div>
      )}
      {isInvoice && depositCents > 0 && (
        <div className={s.depositBox}>
          <div><span>Deposit due {formatDate(draft.depositDue ?? '')}</span><strong>{formatLineMoney(depositCents)}</strong></div>
          <div><span>Balance, due when we let you know</span><strong>{formatLineMoney(total - depositCents)}</strong></div>
        </div>
      )}
      {isInvoice && split.monthly !== 0 && (
        <p className={s.paperNotes}>Includes the first month of monthly services ({formatLineMoney(split.monthly)}/month).</p>
      )}

      {!isInvoice && (() => {
        // An estimate's payment terms (migration 064), as the client sees them.
        const line = estimateTermsLine({ deposit_percent: Number.parseFloat(draft.estDeposit ?? '') || null, amount_cents: total, line_items: items, payment_plan: draft.estPlan ?? null,
          pay_over_time: offersPayOverTime({ offer_pay_over_time: draft.estOfferPlan, payment_plan: draft.estPlan, line_items: items }) });
        return line ? <p className={s.paperNotes} style={{ fontWeight: 700 }}>{line}</p> : null;
      })()}
      {draft.notes.trim() && <p className={s.paperNotes}>{draft.notes.trim()}</p>}
    </section>
  );
}

/**
 * "Partner – Social media management" (079): months, posts each month (ramping
 * up), the post mix, platforms and community management, priced from the
 * partner rates (Price list → Partner social media rates). Saving writes its
 * lines: planning, post creation, community management, cross-posting. The
 * descriptions are written from the settings; rewrite any of them here.
 */
function SocialDialog({ tier, rates, initial, onSave, onClose }: {
  tier: string | null; rates: PartnerRates; initial: SocialConfig | null;
  onSave: (c: SocialConfig) => void; onClose: () => void;
}) {
  const year = new Date().getFullYear() + 1;
  const [c, setC] = useState<SocialConfig>(() => initial ?? {
    tier, start: `${year}-03`, end: `${year}-06`, posts: [4, 6, 8, 12],
    mix: { promo: 0, branded: 0, supplied: 30 }, platforms: 'facebook', community: 'few', edited: {},
  });
  const months = monthsBetween(c.start, c.end);
  // The posts follow the months: keep what's typed, add 0 for new months.
  const posts = months.map((_, i) => c.posts[i] ?? 0);
  const config: SocialConfig = { ...c, tier, posts };
  const preview = months.length ? socialLines(config, rates) : [];
  const total = preview.reduce((n, x) => n + x.line.amount_cents, 0);
  const warn = months.length ? mixWarning(config) : null;
  const monthName = (ym: string) => new Date(`${ym}-15T12:00:00Z`).toLocaleDateString('en-US', { month: 'short', year: '2-digit', timeZone: 'UTC' });
  const setMix = (k: keyof SocialConfig['mix'], v: string) => setC((x) => ({ ...x, mix: { ...x.mix, [k]: Math.max(0, Math.floor(Number(v) || 0)) } }));

  return (
    <div className={s.drawerBackdrop} style={{ alignItems: 'center', justifyContent: 'center', padding: 16 }}
      onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className={`${s.sendDialog} ${s.socialDialog}`} role="dialog" aria-modal="true" aria-labelledby="social-title">
        <h2 id="social-title" className={s.drawerTitle}>Partner – Social media management{tier ? ` · ${tier}` : ''}</h2>

        <div className={s.socialRow}>
          <label><span className={p.label}>Start month</span>
            <input className={p.input} type="month" value={c.start} onChange={(e) => e.target.value && setC((x) => ({ ...x, start: e.target.value }))} /></label>
          <label><span className={p.label}>End month</span>
            <input className={p.input} type="month" value={c.end} onChange={(e) => e.target.value && setC((x) => ({ ...x, end: e.target.value }))} /></label>
          <span className={s.socialCount}>{months.length ? `${months.length} month${months.length === 1 ? '' : 's'} · ${monthRange(c.start, c.end)}` : 'The end is before the start'}</span>
        </div>

        {months.length > 0 && (<>
          <div>
            <span className={p.label}>Posts each month</span>
            <div className={s.socialMonths}>
              {months.map((m, i) => (
                <label key={m}><small>{monthName(m)}</small>
                  <input className={p.input} inputMode="numeric" value={posts[i]}
                    onChange={(e) => { const n = Math.max(0, Math.floor(Number(e.target.value) || 0)); setC((x) => { const next = months.map((_, j) => x.posts[j] ?? 0); next[i] = n; return { ...x, posts: next }; }); }} />
                </label>
              ))}
              <span className={s.socialCount}>{totalPosts(config)} posts</span>
            </div>
          </div>

          <div>
            <span className={p.label}>Post mix</span>
            <div className={s.socialMonths}>
              <label><small>Promo graphics</small><input className={p.input} inputMode="numeric" value={c.mix.promo} onChange={(e) => setMix('promo', e.target.value)} /></label>
              <label><small>Branded/carousels</small><input className={p.input} inputMode="numeric" value={c.mix.branded} onChange={(e) => setMix('branded', e.target.value)} /></label>
              <label><small>Supplied content</small><input className={p.input} inputMode="numeric" value={c.mix.supplied} onChange={(e) => setMix('supplied', e.target.value)} /></label>
              <span className={s.socialCount}>{mixTotal(config)} of {totalPosts(config)}</span>
            </div>
            {warn && <p className={s.warn}>{warn}</p>}
            <p className={s.stepHint}>Promo graphics are designed and charged in the graphics lines; here they only pay for writing and scheduling, so they’re never charged twice.</p>
          </div>

          <div className={s.socialRow}>
            <div><span className={p.label}>Platforms</span>
              <div className={s.quickDates}>
                {(['facebook', 'instagram', 'both'] as const).map((v) => (
                  <button key={v} type="button" className={`${s.chip} ${c.platforms === v ? s.chipOn : ''}`} onClick={() => setC((x) => ({ ...x, platforms: v }))}>
                    {v === 'facebook' ? 'Facebook' : v === 'instagram' ? 'Instagram' : 'Both'}
                  </button>
                ))}
              </div>
            </div>
            <div><span className={p.label}>Community management</span>
              <div className={s.quickDates}>
                {(['none', 'few', 'daily'] as const).map((v) => (
                  <button key={v} type="button" className={`${s.chip} ${c.community === v ? s.chipOn : ''}`} onClick={() => setC((x) => ({ ...x, community: v }))}>
                    {v === 'none' ? 'None' : v === 'few' ? 'A few times a week' : 'Daily'}
                  </button>
                ))}
              </div>
            </div>
          </div>

          <div>
            <span className={p.label}>The lines it adds · {formatLineMoney(total)}</span>
            <div className={s.socialLines}>
              {preview.map(({ key, line, auto }) => (
                <div key={key} className={s.socialLine}>
                  <div className={s.socialLineHead}><strong>{line.name}</strong><span>{formatLineMoney(line.amount_cents)}</span></div>
                  <textarea className={p.textarea} rows={3} value={c.edited[key] ?? auto}
                    onChange={(e) => setC((x) => ({ ...x, edited: { ...x.edited, [key]: e.target.value } }))} />
                  {c.edited[key] !== undefined && c.edited[key] !== auto && (
                    <button type="button" className={s.linkBtn} onClick={() => setC((x) => { const edited = { ...x.edited }; delete edited[key]; return { ...x, edited }; })}>Rewrite from the settings</button>
                  )}
                </div>
              ))}
            </div>
          </div>
        </>)}

        <div className={s.sendActions}>
          <button type="button" className={p.btn} onClick={onClose}>Cancel</button>
          <button type="button" className={`${p.btn} ${p.btnPrimary}`} disabled={!months.length} onClick={() => {
            // Keep only descriptions that were actually rewritten.
            const edited = Object.fromEntries(Object.entries(c.edited).filter(([k, v]) => preview.find((x) => x.key === k)?.auto !== v));
            onSave({ ...config, edited });
          }}>{initial ? 'Update the lines' : 'Add the lines'}</button>
        </div>
      </div>
    </div>
  );
}
