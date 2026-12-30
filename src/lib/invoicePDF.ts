import { installmentsOf, planOf, planText } from './paymentPlan';
import { amountText, clientRows, defaultSelection, formatLineMoney, hasChoices, hasRange, isMonthly, isPhased, rangeText, rangeTotals, matrixCellText, splitTotals, tierMatrix, tierSections, tierTotal, tiersOf, type EndTotals, type LineItem, type LineSelection } from './lineItems';
import { dueNow } from './invoiceDeposit';

export interface InvoiceForPDF {
  /** Partner pricing (079): false hides "Standard $650 · Partner $450" on partner lines. */
  show_standard?: boolean;
  invoice_number: string;
  project_name: string;
  amount_cents: number;
  invoice_date: string;
  /** For an estimate: the date it's good until (may be blank). */
  due_date: string;
  status: string;
  /** From the invoice builder; older invoices print as one line. */
  line_items?: LineItem[] | null;
  notes?: string | null;
  kind?: 'invoice' | 'estimate';
  /** Category subtotals instead of every line (migration 047). */
  totals_only?: boolean | null;
  /** A deposit first (migration 048). */
  deposit_cents?: number | null;
  deposit_due_date?: string | null;
  deposit_paid_at?: string | null;
  balance_open?: boolean | null;
  /** Tiers (migration 061): each option's total — shared lines included, no extras. Worked out from the lines when absent. */
  options?: OptionTotal[] | null;
  /** An estimate with options or extras: the current choice, project and monthly apart (the rows can't be re-added). */
  split?: { oneTime: number; monthly: number } | null;
  /** The client's choice, once they've accepted. */
  selection?: LineSelection | null;
  /** An estimate's payment terms (migration 064): a deposit to start, as a percent. */
  deposit_percent?: number | null;
  /** Pay over time (migration 069): an estimate's plan, or an invoice's schedule. */
  payment_plan?: unknown;
  /** Pay over time on request (migration 082): offered when they accept. */
  pay_over_time?: boolean;
  installments?: unknown;
}

/** One option's total: the project's cents, project and monthly apart, and how it reads. */
export type OptionTotal = { tier: string; total_cents: number; split?: { oneTime: number; monthly: number }; label?: string };

/**
 * An estimate's payment terms as one line (migration 064), or null: "50%
 * deposit to start — $1,200, invoiced when you accept. The remaining $1,200
 * is invoiced upon final approval." Not for phases or a price range (their own estimates
 * come later).
 */
export function estimateTermsLine(e: Pick<InvoiceForPDF, 'deposit_percent' | 'amount_cents' | 'line_items' | 'split'> & { selection?: LineSelection | null; payment_plan?: unknown; pay_over_time?: boolean }): string | null {
  // Pay over time (migration 069) comes first.
  const plan = planOf(e.payment_plan);
  if (plan) return [planText(plan), monthlyTerms(e)].filter(Boolean).join(' ');
  // Pay over time on request (082): said after the usual terms.
  const monthly = monthlyTerms(e);
  const base = [depositTerms(e), monthly].filter(Boolean).join(' ') || null;
  if (!e.pay_over_time) return base;
  const ask = 'Prefer to pay over time? Choose it when you accept, and we’ll set up a payment plan with you before anything is invoiced.';
  return base ? `${base} ${ask}` : `Payment terms: invoiced in full when you accept. ${ask}`;
}

/** Beside a project total: monthly services are billed on their own (103). */
function monthlyTerms(e: Pick<InvoiceForPDF, 'line_items' | 'split'> & { selection?: LineSelection | null }): string | null {
  const lines = (e.line_items ?? []) as LineItem[];
  if (isPhased(lines) || hasRange(lines)) return null;
  if (tiersOf(lines).length && !e.selection?.tier) {
    return lines.some((it) => !it.optional && isMonthly(it) && it.amount_cents > 0) && lines.some((it) => !isMonthly(it) && it.amount_cents > 0)
      ? 'Monthly services aren’t part of the project total. They’re billed each month once they start.' : null;
  }
  const split = e.split ?? splitTotals(lines, e.selection);
  return split.monthly > 0 && split.oneTime > 0
    ? `Monthly services (${formatLineMoney(split.monthly)}/month) aren’t part of the project total. They’re billed each month once they start.` : null;
}

function depositTerms(e: Pick<InvoiceForPDF, 'deposit_percent' | 'amount_cents' | 'line_items'> & { selection?: LineSelection | null }): string | null {
  const pct = Number(e.deposit_percent ?? 0);
  const lines = (e.line_items ?? []) as LineItem[];
  if (!(pct > 0 && pct < 100) || isPhased(lines) || hasRange(lines)) return null;
  // Tiers, before the client picks: no amounts — the deposit is a share of the option they choose.
  if (tiersOf(lines).length && !e.selection?.tier) return `Payment terms: ${pct}% deposit to start on the option you choose, invoiced when you accept. The rest is invoiced upon final approval.`;
  const deposit = Math.round((e.amount_cents * pct) / 100);
  return `Payment terms: ${pct}% deposit to start — ${formatLineMoney(deposit)}, invoiced when you accept. The remaining ${formatLineMoney(e.amount_cents - deposit)} is invoiced upon final approval.`;
}

type Row = {
  name: string; description: string; hours: number | null; amount: string; heading?: boolean;
  /** Options (Dec 2026): a solid band in the option's colour… */
  band?: { bg: string; fg: string };
  /** …a smaller heading inside it ("Add-ons for…"), in that colour… */
  sub?: string;
  /** …and its lines, with a bar of that colour down the left. */
  tint?: string;
};

/** Each option's total, from the PDF data or worked out from full lines. */
export function optionTotals(invoice: Pick<InvoiceForPDF, 'line_items' | 'options'>): OptionTotal[] {
  if (invoice.options?.length) return invoice.options;
  const lines = (invoice.line_items ?? []) as LineItem[];
  return tiersOf(lines).map((tier) => {
    const ends = rangeTotals(lines, { tier, optional: [] });
    return { tier, total_cents: tierTotal(lines, tier), split: ends.low, label: rangeText(ends.low, ends.high) };
  });
}


/** What the table prints: every line, or one row per category. */
export function tableRows(invoice: InvoiceForPDF): Row[] {
  const lines = invoice.line_items ?? [];
  if (!lines.length) {
    return [{ name: invoice.project_name || 'Creative Services', description: '', hours: null, amount: fmtMoney(invoice.amount_cents) }];
  }
  const rows = clientRows(lines as LineItem[], !!invoice.totals_only);
  // A line in only one end of a price range (migration 063) says so.
  // Partner pricing (079): "Standard $650 · Partner $450" above the description, unless hidden on the estimate.
  const ref = (r: (typeof rows)[number]) => (invoice.show_standard !== false && r.reference ? `${r.reference}\n` : '');
  const plain = (r: (typeof rows)[number]): Row => ({ name: `${r.name}${r.range ? ` (${r.range} end)` : ''}`, description: `${ref(r)}${r.description.trim()}`.trim(), hours: r.hours,
    amount: r.percent_off && !r.oneTime && !r.monthly ? `${r.percent_off}% off` : amountText(r.oneTime, r.monthly) });
  if (isPhased(rows)) {
    // Phases (migration 062): each phase with its terms, its lines and its subtotal — no grand total.
    const approved = invoice.selection?.phases;
    return phaseGroups(rows).flatMap((g, n): Row[] => [
      { name: `Phase ${n + 1}: ${g.name}${g.timeline ? ` · ${g.timeline}` : ''}${approved?.includes(g.name) ? ' — approved' : ''}`, description: g.terms ? `Payment terms: ${g.terms}` : '', hours: null, amount: '', heading: true },
      ...g.rows.map(plain),
      { name: `Phase ${n + 1} ${g.ranged ? 'price range' : 'total'}`, description: '', hours: null, amount: g.ranged ? rangeText(g.low, g.high) : amountText(g.oneTime, g.monthly) },
    ]);
  }
  if (!hasChoices(rows)) return rows.map(plain);
  // Tiers and extras, laid out to read (Dec 2026): what every option includes,
  // then a colour band per option with its total, its lines and its own
  // add-ons, then extras for any option.
  const totals = optionTotals(invoice);
  const chosen = invoice.selection;
  const sec = tierSections(rows);
  const BLACK = { bg: '#0a0a0a', fg: '#ffffff' };
  const extraRow = (r: (typeof rows)[number], tint?: string): Row => {
    const ticked = chosen && r.source !== undefined && chosen.optional.includes(r.source);
    return { ...plain(r), name: `${r.name}${ticked ? ' — added' : chosen ? '' : ' (optional)'}`, ...(tint ? { tint } : {}) };
  };
  const out: Row[] = [];
  if (sec.shared.length) {
    out.push({ name: sec.options.length ? 'Included in every option' : 'Included', description: '', hours: null, amount: '', band: BLACK });
    out.push(...sec.shared.map((r) => ({ ...plain(r), tint: BLACK.bg })));
  }
  for (const o of sec.options) {
    const t = totals.find((x) => x.tier === o.tier);
    out.push({
      name: `Option ${o.n + 1}: ${o.tier}${chosen?.tier === o.tier ? ' — chosen' : ''}`,
      description: sec.shared.length ? 'Everything included in every option, plus:' : '',
      hours: null, amount: t ? t.label ?? formatLineMoney(t.total_cents) : '', band: o.color,
    });
    out.push(...o.rows.map((r) => ({ ...plain(r), tint: o.color.bg })));
    if (o.extras.length) {
      out.push({ name: `Add-ons for ${o.tier}`, description: '', hours: null, amount: '', sub: o.color.bg });
      out.push(...o.extras.map((r) => extraRow(r, o.color.bg)));
    }
  }
  if (sec.sharedExtras.length) {
    out.push({ name: 'Optional extras', description: chosen ? 'Ticked extras are in the total' : sec.options.length ? 'Add to any option' : 'Add any of these', hours: null, amount: '', sub: '#0a0a0a' });
    out.push(...sec.sharedExtras.map((r) => extraRow(r)));
  }
  return out;
}

/** The line under a tiered estimate before an option is picked, and under a phased one — in Lauren's voice, to the client. */
export const TIERS_NOTE = 'Choose the option that fits you best — your total is the price of the option you pick.';
export const PHASES_NOTE = 'Each phase is priced and paid on its own terms. Approve the phases you’re ready for, and I’ll send the estimate for each one.';

/** Client rows grouped by phase, in order, with each phase's terms and subtotal (from the rows, which may be collapsed). */
export function phaseGroups<R extends { phase?: string; phase_terms?: string; phase_timeline?: string; range?: 'low' | 'high'; oneTime: number; monthly: number }>(rows: R[]) {
  // oneTime / monthly are the low end; with a price range (migration 063), low and high are both ends.
  const out: { name: string; terms: string; timeline: string; rows: R[]; oneTime: number; monthly: number; ranged: boolean; low: EndTotals; high: EndTotals }[] = [];
  for (const r of rows) {
    if (!r.phase) continue;
    let g = out.find((x) => x.name === r.phase);
    if (!g) { g = { name: r.phase, terms: '', timeline: '', rows: [], oneTime: 0, monthly: 0, ranged: false, low: { oneTime: 0, monthly: 0 }, high: { oneTime: 0, monthly: 0 } }; out.push(g); }
    if (!g.terms && r.phase_terms) g.terms = r.phase_terms;
    if (!g.timeline && r.phase_timeline) g.timeline = r.phase_timeline;
    g.rows.push(r);
    if (r.range) g.ranged = true;
    if (r.range !== 'high') { g.oneTime += r.oneTime; g.monthly += r.monthly; g.low.oneTime += r.oneTime; g.low.monthly += r.monthly; }
    if (r.range !== 'low') { g.high.oneTime += r.oneTime; g.high.monthly += r.monthly; }
  }
  return out;
}

/** Whole dollars stay whole; cents show when there are any. */
const fmtMoney = formatLineMoney;

function fmtDate(s: string) {
  if (!s) return '—';
  // A bare date is a calendar day, not UTC midnight (which prints the day before in Dallas).
  return new Date(s.length === 10 ? `${s}T00:00:00` : s).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' });
}

export async function fetchImageAsBase64(src: string): Promise<{ data: string; w: number; h: number }> {
  const res = await fetch(src);
  const blob = await res.blob();
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const img = new Image();
      img.onload = () => resolve({ data: reader.result as string, w: img.naturalWidth, h: img.naturalHeight });
      img.onerror = reject;
      img.src = reader.result as string;
    };
    reader.onerror = reject;
    reader.readAsDataURL(blob);
  });
}

/** Downloads the PDF; with { output: 'base64' } returns it instead (for emailing). */
// The site's type (Poppins Medium / Bold) in the PDF, from /public/fonts; Helvetica if it can't load.
let poppinsCache: { medium: string; bold: string } | null = null;
async function fontBase64(path: string): Promise<string> {
  const buf = new Uint8Array(await (await fetch(path)).arrayBuffer());
  let bin = '';
  for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode(...buf.subarray(i, i + 0x8000));
  return btoa(bin);
}
type PdfDoc = { addFileToVFS: (name: string, data: string) => void; addFont: (file: string, family: string, style: string) => void };
async function brandFont(doc: PdfDoc): Promise<string> {
  try {
    if (!poppinsCache) {
      const [medium, bold] = await Promise.all([fontBase64('/fonts/Poppins-Medium.ttf'), fontBase64('/fonts/Poppins-Bold.ttf')]);
      poppinsCache = { medium, bold };
    }
    doc.addFileToVFS('Poppins-Medium.ttf', poppinsCache.medium);
    doc.addFileToVFS('Poppins-Bold.ttf', poppinsCache.bold);
    doc.addFont('Poppins-Medium.ttf', 'Poppins', 'normal');
    doc.addFont('Poppins-Bold.ttf', 'Poppins', 'bold');
    return 'Poppins';
  } catch {
    return 'helvetica';
  }
}

export async function generateInvoicePDF(invoice: InvoiceForPDF, clientName?: string | null, opts: { output?: 'save' | 'base64'; address?: string | null } = {}): Promise<string | void> {
  const { default: jsPDF } = await import('jspdf');
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const F = await brandFont(doc as unknown as PdfDoc);

  const isEstimate = invoice.kind === 'estimate';
  const W = 210;
  const M = 22;

  // ── Pink side stripe ────────────────────────────────────────────────────────
  doc.setFillColor('#e50586');
  doc.rect(W - 7, 0, 7, 297, 'F');

  // ── Header area ─────────────────────────────────────────────────────────────
  // Logo
  try {
    const logo = await fetchImageAsBase64('/new-thrive/logo.png');
    const logoW = 44;
    const logoH = (logo.h / logo.w) * logoW;
    doc.addImage(logo.data, 'PNG', M, 14, logoW, logoH);
  } catch {
    doc.setFont(F, 'bold');
    doc.setFontSize(14);
    doc.setTextColor('#0a0a0a');
    doc.text('Thrive Creative Studios', M, 22);
  }

  // "INVOICE" heading (top-right)
  doc.setFont(F, 'bold');
  doc.setFontSize(34);
  doc.setTextColor('#0a0a0a');
  doc.text(isEstimate ? 'Estimate' : 'Invoice', W - M - 7, 23, { align: 'right' });

  // Pink underline
  doc.setFillColor('#e50586');
  doc.rect(M, 36, W - M * 2 - 7, 1.2, 'F');

  // Studio URL
  doc.setFont(F, 'normal');
  doc.setFontSize(8);
  doc.setTextColor('#808080');
  doc.text('thrivecreativestudios.org', M, 42);

  // ── Invoice meta (right column) ─────────────────────────────────────────────
  const metaRows = [
    { label: isEstimate ? 'Estimate' : 'Invoice', value: invoice.invoice_number },
    { label: isEstimate ? 'Date' : 'Invoice date', value: fmtDate(invoice.invoice_date) },
    ...(isEstimate && !invoice.due_date ? [] : [{ label: isEstimate ? 'Good until' : 'Due date', value: fmtDate(invoice.due_date) }]),
  ];
  let ry = 42;
  const rx = W - M - 7;
  for (const row of metaRows) {
    doc.setFont(F, 'bold');
    doc.setFontSize(7);
    doc.setTextColor('#808080');
    doc.text(row.label, rx, ry, { align: 'right' });
    ry += 4.5;
    doc.setFont(F, 'normal');
    doc.setFontSize(10.5);
    doc.setTextColor('#0a0a0a');
    doc.text(row.value, rx, ry, { align: 'right' });
    ry += 7;
  }

  // ── Billed To (left column) ──────────────────────────────────────────────────
  let ly = 50;
  if (clientName) {
    doc.setFont(F, 'bold');
    doc.setFontSize(7);
    doc.setTextColor('#808080');
    doc.text(isEstimate ? 'Prepared for' : 'Billed to', M, ly);
    ly += 5;
    doc.setFont(F, 'bold');
    doc.setFontSize(14);
    doc.setTextColor('#0a0a0a');
    // A long name wraps before it reaches the dates on the right.
    const nameLines = (doc.splitTextToSize(clientName, 108) as string[]).slice(0, 3);
    doc.text(nameLines, M, ly);
    ly += 8 + (nameLines.length - 1) * 5.5;
    // Their billing address (migration 071), under the name.
    const addr = (opts.address ?? '').split('\n').map((l) => l.trim()).filter(Boolean);
    if (addr.length) {
      doc.setFont(F, 'normal');
      doc.setFontSize(10);
      doc.setTextColor('#0a0a0a');
      ly -= 2;
      for (const line of addr.slice(0, 5)) { doc.text(doc.splitTextToSize(line, 100) as string[], M, ly); ly += 5; }
      ly += 3;
    }
  }
  // With itemised lines, the project name no longer prints as the only line.
  if (invoice.line_items?.length && invoice.project_name) {
    doc.setFont(F, 'bold');
    doc.setFontSize(7);
    doc.setTextColor('#808080');
    doc.text('Project', M, ly);
    ly += 5;
    doc.setFont(F, 'normal');
    doc.setFontSize(11);
    doc.setTextColor('#0a0a0a');
    doc.text(doc.splitTextToSize(invoice.project_name, 100) as string[], M, ly);
    ly += 6;
  }

  // ── Line items table ─────────────────────────────────────────────────────────
  const tableW = W - M * 2 - 7;
  const lines = tableRows(invoice);
  const showHours = lines.some((l) => l.hours !== null);
  const amountX = M + tableW - 5;
  const hoursX = amountX - 34;
  const nameW = (showHours ? hoursX - 14 : amountX - 34) - (M + 5);

  const header = (top: number) => {
    doc.setFillColor('#f6f5f4');
    doc.rect(M, top, tableW, 9, 'F');
    doc.setFont(F, 'bold');
    doc.setFontSize(7.5);
    doc.setTextColor('#808080');
    doc.text('Description', M + 5, top + 6);
    if (showHours) doc.text('Hours', hoursX, top + 6, { align: 'right' });
    doc.text('Amount', amountX, top + 6, { align: 'right' });
    return top + 9;
  };

  const pageBottom = 262;
  const stripe = () => { doc.setFillColor('#e50586'); doc.rect(W - 7, 0, 7, 297, 'F'); };
  let startY = Math.max(ry + 4, ly + 10);

  // Options (Dec 2026): first the options side by side — every item down the
  // side, each option's price across, totals, then add-ons — and the breakdown
  // on the next page.
  const allLines = (invoice.line_items ?? []) as LineItem[];
  if (isEstimate && tiersOf(allLines).length && !isPhased(allLines)) {
    const m = tierMatrix(allLines);
    const totalsBy = optionTotals(invoice);
    const labelW = tableW * 0.46;
    const colW = (tableW - labelW) / m.tiers.length;
    const colX = (n: number) => M + labelW + n * colW;
    let my = startY;
    doc.setFont(F, 'bold');
    doc.setFontSize(12);
    doc.setTextColor('#0a0a0a');
    doc.text(invoice.selection?.tier ? 'Your options' : 'Your options, side by side', M, my + 3);
    my += 6;
    const head = (top: number) => {
      m.tiers.forEach((t) => {
        const x = colX(t.n) + 1;
        doc.setFillColor(t.color.bg);
        doc.roundedRect(x, top, colW - 2, 16, 2.5, 2.5, 'F');
        doc.setTextColor(t.color.fg);
        doc.setFont(F, 'normal'); doc.setFontSize(6.5);
        doc.text(`Option ${t.n + 1}${invoice.selection?.tier === t.tier ? ' — chosen' : ''}`, x + (colW - 2) / 2, top + 4.2, { align: 'center' });
        // The option's name shrinks to fit its column rather than being cut off.
        doc.setFont(F, 'bold');
        let fs = 9.5;
        doc.setFontSize(fs);
        while (fs > 6.5 && doc.getTextWidth(t.tier) > colW - 5) { fs -= 0.25; doc.setFontSize(fs); }
        doc.text(doc.splitTextToSize(t.tier, colW - 5)[0] as string, x + (colW - 2) / 2, top + 8.6, { align: 'center' });
        const tot = totalsBy.find((o) => o.tier === t.tier);
        const totText = tot ? tot.label ?? fmtMoney(tot.total_cents) : '';
        // "$950 + $150/month" shrinks to its column too.
        fs = 11.5;
        doc.setFontSize(fs);
        while (fs > 6 && doc.getTextWidth(totText) > colW - 5) { fs -= 0.25; doc.setFontSize(fs); }
        doc.text(totText, x + (colW - 2) / 2, top + 13.8, { align: 'center' });
      });
      doc.setFont(F, 'bold'); doc.setFontSize(7); doc.setTextColor('#808080');
      doc.text('What’s included', M, top + 14);
      return top + 17;
    };
    my = head(my);
    const row = (label: string, cells: (typeof m.rows)[number]['cells'], plus: boolean) => {
      doc.setFont(F, 'normal'); doc.setFontSize(8);
      const labelLines = doc.splitTextToSize(label, labelW - 4) as string[];
      const h = labelLines.length * 3.3 + 2.9;
      if (my + h > pageBottom) { doc.addPage(); stripe(); my = head(20); }
      doc.setTextColor('#141414');
      doc.text(labelLines, M + 1, my + 3.9);
      cells.forEach((c, n) => {
        const cx = colX(n) + colW / 2;
        doc.setFillColor(m.tiers[n].color.bg);
        doc.rect(colX(n) + 1, my, 0.8, h, 'F');
        // The price, with its note ("7 × $65") small beside it, centred together.
        const price = matrixCellText(c, plus);
        doc.setFont(F, c ? 'bold' : 'normal'); doc.setFontSize(8.8);
        const pw = doc.getTextWidth(price);
        doc.setFont(F, 'normal'); doc.setFontSize(6.3);
        const note = c?.note ? (doc.splitTextToSize(c.note, colW - pw - 6)[0] as string) : '';
        const nw = note ? doc.getTextWidth(note) + 1.2 : 0;
        const x0 = cx - (pw + nw) / 2;
        doc.setFont(F, c ? 'bold' : 'normal'); doc.setFontSize(8.8);
        doc.setTextColor(c ? '#0a0a0a' : '#b3b3b3');
        doc.text(price, x0, my + 3.9);
        if (note) {
          doc.setFont(F, 'normal'); doc.setFontSize(6.3); doc.setTextColor('#6b6b6b');
          doc.text(note, x0 + pw + 1.2, my + 3.9);
        }
      });
      doc.setDrawColor('#ececec');
      doc.line(M, my + h, M + tableW, my + h);
      my += h;
    };
    for (const r of m.rows) row(r.label, r.cells, false);
    // Totals in each option's colour.
    if (my + 10 > pageBottom) { doc.addPage(); stripe(); my = head(20); }
    doc.setFont(F, 'bold'); doc.setFontSize(9.5); doc.setTextColor('#0a0a0a');
    doc.text('Total', M + 1, my + 5.8);
    m.tiers.forEach((t) => {
      const tot = totalsBy.find((o) => o.tier === t.tier);
      doc.setFillColor(t.color.bg);
      doc.roundedRect(colX(t.n) + 1, my + 1, colW - 2, 7.5, 2, 2, 'F');
      doc.setTextColor(t.color.fg);
      const totText = tot ? tot.label ?? fmtMoney(tot.total_cents) : '';
      let fs = 10.5;
      doc.setFontSize(fs);
      while (fs > 6 && doc.getTextWidth(totText) > colW - 5) { fs -= 0.25; doc.setFontSize(fs); }
      doc.text(totText, colX(t.n) + colW / 2, my + 6.1, { align: 'center' });
    });
    my += 11;
    if (m.addOns.length) {
      if (my + 14 > pageBottom) { doc.addPage(); stripe(); my = head(20); }
      doc.setFont(F, 'bold'); doc.setFontSize(9); doc.setTextColor('#0a0a0a');
      doc.text('Optional add-ons', M + 1, my + 5);
      const aw = doc.getTextWidth('Optional add-ons');
      doc.setFont(F, 'normal'); doc.setFontSize(7.5); doc.setTextColor('#6b6b6b');
      doc.text('— not in the totals above', M + 3 + aw, my + 5);
      doc.setDrawColor('#0a0a0a'); doc.line(M, my + 6.8, M + tableW, my + 6.8);
      my += 6.8;
      for (const r of m.addOns) row(r.label, r.cells, true);
    }
    doc.setFont(F, 'normal'); doc.setFontSize(8.5); doc.setTextColor('#808080');
    doc.text('The full breakdown of each option, with what every item includes, follows.', M, Math.min(my + 5, pageBottom + 6));
    // The breakdown on its own page.
    doc.addPage();
    stripe();
    doc.setFont(F, 'bold'); doc.setFontSize(13); doc.setTextColor('#0a0a0a');
    doc.text('The breakdown', M, 22);
    startY = 27;
  }

  let y = header(startY);

  for (const line of lines) {
    doc.setFont(F, 'bold');
    doc.setFontSize(11);
    const nameLines = doc.splitTextToSize(line.name, nameW) as string[];
    doc.setFont(F, 'normal');
    doc.setFontSize(9);
    const descLines = line.description
      ? line.description.split('\n').flatMap((d) => doc.splitTextToSize(d, nameW) as string[])
      : [];
    const rowH = 6 + nameLines.length * 5.4 + descLines.length * 4.4 + 3;

    // Options (Dec 2026): a band starts each option a little apart from the one before.
    if (line.band && y > 40) y += 3;
    // A band or sub-heading never sits alone at the foot of a page.
    if (y + rowH + (line.band || line.sub ? 18 : 0) > pageBottom) {
      doc.addPage();
      doc.setFillColor('#e50586');
      doc.rect(W - 7, 0, 7, 297, 'F');
      y = header(20);
    }

    if (line.heading) {
      doc.setFillColor('#e50586');
      doc.rect(M, y, tableW, rowH, 'F');
    }
    if (line.band) {
      doc.setFillColor(line.band.bg);
      doc.rect(M, y, tableW, rowH, 'F');
    }
    if (line.sub) {
      doc.setFillColor('#f6f5f4');
      doc.rect(M, y, tableW, rowH, 'F');
    }
    if (line.tint || line.sub) {
      doc.setFillColor(line.tint ?? line.sub!);
      doc.rect(M, y, 1.6, rowH, 'F');
    }
    doc.setDrawColor('#e5e5e5');
    doc.line(M, y + rowH, M + tableW, y + rowH);

    let ty = y + 7.5;
    doc.setFont(F, 'bold');
    doc.setFontSize(11);
    doc.setTextColor(line.band ? line.band.fg : line.sub ? line.sub : line.heading ? '#ffffff' : '#0a0a0a');
    doc.text(nameLines, M + 5, ty);
    doc.text(line.amount, amountX, ty, { align: 'right' });
    if (showHours && line.hours !== null) {
      doc.setFont(F, 'normal');
      doc.text(String(line.hours), hoursX, ty, { align: 'right' });
    }
    ty += nameLines.length * 5.4;
    if (descLines.length) {
      doc.setFont(F, 'normal');
      doc.setFontSize(9);
      doc.setTextColor(line.band ? line.band.fg : line.heading ? '#ffffff' : '#666666');
      doc.text(descLines, M + 5, ty - 0.5, { lineHeightFactor: 1.4 });
    }
    y += rowH;
  }

  // Total row (dark bg). An estimate with monthly lines shows one-time and
  // monthly apart; an invoice is due in full, first month included.
  const sel = invoice.line_items?.length && hasChoices(invoice.line_items as LineItem[])
    ? defaultSelection(invoice.line_items as LineItem[], invoice.selection) : null;
  const split = invoice.split ? invoice.split : invoice.line_items?.length ? splitTotals(invoice.line_items as LineItem[], sel) : { oneTime: invoice.amount_cents, monthly: 0 };
  const choiceLabel = sel?.tier ? ` — ${sel.tier}${invoice.selection ? '' : ', no extras'}` : sel && !invoice.selection ? ' — no extras' : '';
  // A phased estimate has no grand total: each phase's subtotal is in the table.
  const ranged = !!invoice.line_items?.length && hasRange(invoice.line_items as LineItem[]);
  const ends = ranged ? rangeTotals(invoice.line_items as LineItem[], sel) : null;
  const tiersUnchosen = !!invoice.line_items?.length && tiersOf(invoice.line_items as LineItem[]).length > 0 && !invoice.selection?.tier;
  const totals: { label: string; value: string }[] = invoice.line_items?.length && isPhased(invoice.line_items as LineItem[]) ? []
    // Tiers before the client picks: no total — each option's price is in the table.
    : tiersUnchosen ? []
    // A price range (migration 063): low – high, the final price comes in a later estimate.
    : ends ? [{ label: `Price range${sel?.tier ? ` — ${sel.tier}` : ''}`, value: rangeText(ends.low, ends.high) }]
    : sel && !split.monthly
    ? [{ label: `${isEstimate ? 'Estimate total' : 'Total due'}${choiceLabel}`, value: fmtMoney(split.oneTime) }]
    : isEstimate && split.monthly
    ? [
        ...(split.oneTime ? [{ label: `One-time total${choiceLabel}`, value: fmtMoney(split.oneTime) }] : []),
        { label: 'Monthly', value: `${fmtMoney(split.monthly)}/month` },
      ]
    : [{ label: isEstimate ? 'Estimate total' : 'Total due', value: fmtMoney(invoice.amount_cents) }];
  if (y + 15 * totals.length > pageBottom) { doc.addPage(); y = 20; }
  const totalY = y;
  totals.forEach((t, i) => {
    const ty = totalY + i * 15;
    doc.setFillColor('#0a0a0a');
    doc.rect(M, ty, tableW, 15, 'F');
    doc.setFont(F, 'bold');
    doc.setFontSize(9);
    doc.setTextColor('#808080');
    doc.text(t.label, M + 5, ty + 9.5);
    doc.setFontSize(17);
    doc.setTextColor('#ffffff');
    doc.text(t.value, M + tableW - 5, ty + 10, { align: 'right' });
  });

  let after = totalY + 15 * totals.length + 7;

  // A deposit first: what's due now and what comes later.
  if (!isEstimate && invoice.deposit_cents && invoice.deposit_cents > 0) {
    const dep = invoice.deposit_cents;
    const bal = invoice.amount_cents - dep;
    const rows: [string, string, boolean][] = [
      [invoice.deposit_paid_at ? `Deposit — paid ${fmtDate(invoice.deposit_paid_at.slice(0, 10))}` : `Deposit — due ${fmtDate(invoice.deposit_due_date ?? '')}`, fmtMoney(dep), !invoice.deposit_paid_at],
      [invoice.balance_open === false ? 'Balance — due when we let you know' : `Balance — due ${fmtDate(invoice.due_date)}`, fmtMoney(bal), !!invoice.deposit_paid_at && invoice.balance_open !== false],
    ];
    doc.setDrawColor('#0a0a0a');
    doc.setLineWidth(0.4);
    doc.rect(M, after - 4, tableW, 18);
    rows.forEach(([label, value, now], i) => {
      const ry2 = after + 2 + i * 7.5;
      doc.setFont(F, now ? 'bold' : 'normal');
      doc.setFontSize(10);
      doc.setTextColor(now ? '#e50586' : '#333333');
      doc.text(label, M + 5, ry2);
      doc.text(value, M + tableW - 5, ry2, { align: 'right' });
    });
    after += 22;
  }

  if (!isEstimate && split.monthly) {
    doc.setFont(F, 'normal');
    doc.setFontSize(9);
    doc.setTextColor('#666666');
    doc.text(`Includes the first month of monthly services (${fmtMoney(split.monthly)}/month).`, M, after);
    after += 8;
  }

  // An estimate's payment terms (migration 064).
  const terms = isEstimate ? estimateTermsLine(invoice) : null;
  if (terms) {
    doc.setFont(F, 'bold');
    doc.setFontSize(9.5);
    doc.setTextColor('#0a0a0a');
    const termLines = doc.splitTextToSize(terms, tableW) as string[];
    if (after + termLines.length * 4.6 > pageBottom) { doc.addPage(); after = 20; }
    doc.text(termLines, M, after);
    after += termLines.length * 4.6 + 4;
  }

  // ── Notes ────────────────────────────────────────────────────────────────────
  if (invoice.notes?.trim()) {
    doc.setFont(F, 'normal');
    doc.setFontSize(9.5);
    const noteLines = invoice.notes.trim().split('\n').flatMap((n) => doc.splitTextToSize(n, tableW) as string[]);
    if (after + 6 + noteLines.length * 4.6 > pageBottom) { doc.addPage(); after = 20; }
    doc.setFont(F, 'bold');
    doc.setFontSize(7);
    doc.setTextColor('#808080');
    doc.text('Notes', M, after);
    doc.setFont(F, 'normal');
    doc.setFontSize(9.5);
    doc.setTextColor('#333333');
    doc.text(noteLines, M, after + 5.5);
    after += 10 + noteLines.length * 4.6;
  }

  if (after + 28 > pageBottom) { doc.addPage(); after = 20; }

  if (isEstimate) {
    doc.setFont(F, 'normal');
    doc.setFontSize(9);
    doc.setTextColor('#808080');
    doc.text(
      invoice.due_date ? `This estimate is good until ${fmtDate(invoice.due_date)}.` : 'Thank you for considering Thrive Creative Studios.',
      M, after,
    );
  } else {
    // ── Status badge ──────────────────────────────────────────────────────────────
    const badgeY = after;
    const statusMap: Record<string, { bg: string; text: string; label: string }> = {
      paid:    { bg: '#0cf574', text: '#0a0a0a', label: 'Paid' },
      due:     { bg: '#fd6100', text: '#ffffff', label: 'Payment due' },
      overdue: { bg: '#e50586', text: '#ffffff', label: 'Overdue' },
    };
    // A deposit invoice says which part is due.
    const due = dueNow(invoice);
    const depositBadge = due.kind === 'pay' && due.of ? { bg: '#fd6100', text: '#ffffff', label: `Payment ${due.index! + 1} of ${due.of} due` }
      : due.kind === 'pay' && due.part === 'deposit' ? { bg: '#fd6100', text: '#ffffff', label: 'Deposit due' }
      : due.kind === 'held' ? { bg: '#0cf574', text: '#0a0a0a', label: 'Deposit paid' }
      : due.kind === 'pay' && due.part === 'balance' ? { bg: '#fd6100', text: '#ffffff', label: 'Balance due' }
      : null;
    const badge = depositBadge ?? statusMap[invoice.status] ?? { bg: '#808080', text: '#ffffff', label: invoice.status[0].toUpperCase() + invoice.status.slice(1) };

    const badgePadding = 12;
    doc.setFont(F, 'bold');
    doc.setFontSize(8);
    const badgeLabelW = doc.getTextWidth(badge.label);
    const badgeW = badgeLabelW + badgePadding * 2;
    doc.setFillColor(badge.bg);
    doc.roundedRect(M, badgeY, badgeW, 8, 2, 2, 'F');
    doc.setTextColor(badge.text);
    doc.text(badge.label, M + badgeW / 2, badgeY + 5.5, { align: 'center' });

    // Note for unpaid
    if (invoice.status !== 'paid') {
      doc.setFont(F, 'normal');
      doc.setFontSize(9);
      doc.setTextColor('#808080');
      doc.text(
        due.kind === 'held'
          ? 'Thank you, your deposit is in. We’ll let you know when the balance is ready to pay.'
          : 'Please remit payment by the due date. Thank you for your business!',
        M, badgeY + 20,
      );
    }
    // Pay over time (069): the schedule, each payment with its date and whether it's in.
    const plan = installmentsOf(invoice.installments);
    if (plan) {
      doc.setFont(F, 'normal');
      doc.setFontSize(9);
      doc.setTextColor('#0a0a0a');
      plan.forEach((p, i) => {
        const paid = i === 0 ? !!invoice.deposit_paid_at : !!p.paid_at;
        const when = new Date(`${p.due_date}T12:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
        doc.text(`Payment ${i + 1} of ${plan.length}: ${formatLineMoney(p.cents)} due ${when}${paid ? ' (paid)' : ''}`, M, badgeY + 28 + i * 5);
      });
    }
  }

  // ── Footer ────────────────────────────────────────────────────────────────────
  const footerY = 274;
  doc.setDrawColor('#e5e5e5');
  doc.line(M, footerY, W - M - 7, footerY);

  doc.setFont(F, 'bold');
  doc.setFontSize(9);
  doc.setTextColor('#0a0a0a');
  doc.text('Thrive Creative Studios', M, footerY + 7);
  doc.setFont(F, 'normal');
  doc.setTextColor('#808080');
  doc.text('thrivecreativestudios.org', W - M - 7, footerY + 7, { align: 'right' });

  if (opts.output === 'base64') return doc.output('datauristring').split(',')[1] ?? '';
  doc.save(`${isEstimate ? 'Estimate' : 'Invoice'}-${invoice.invoice_number}.pdf`);
}
