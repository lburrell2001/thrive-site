export const runtime = 'nodejs';

import { planProblem } from '@/lib/paymentPlan';
import { estimateTotal } from '@/lib/lineItems';
import { NextResponse } from 'next/server';
import { badRequest, requireAdmin } from '@/lib/adminAuth';
import type { LineSelection } from '@/lib/lineItems';
import { estimateRow, estimateSchema, missingEstimatesTable, missingTotalsOnly, nextEstimateNumber, withoutTotalsOnly } from '@/lib/estimates';

const INVOICE_COLUMNS = 'id, client_id, invoice_number, project_name, amount_cents, invoice_date, due_date, status';

/** Everything the builder needs: estimates, recent invoices, and who to bill. */
export async function GET(req: Request) {
  const auth = await requireAdmin(req);
  if (!auth.ok) return auth.response;
  const db = auth.db;

  const clientQuery = (cols: string) => db.from('portal_clients').select(cols).eq('role', 'client').order('company_name');
  const [estimates, clientsFirst, contactsFirst] = await Promise.all([
    db.from('estimates').select('*').order('created_at', { ascending: false }).limit(100),
    clientQuery('id, full_name, company_name, billing_address'),
    db.from('crm_contacts').select('id, name, company, email, portal_client_id, billing_address, tags, is_nonprofit, nonprofit_verified').order('name').limit(2000),
  ]);

  // Billing address once 071 is in.
  const clients = clientsFirst.error ? await clientQuery('id, full_name, company_name') : clientsFirst;
  // Contacts' billing address once 072 is in.
  // Nonprofit (080), billing address (072) and tags, falling back before each exists.
  const contactCols = async (cols: string) => (await db.from('crm_contacts').select(cols).order('name').limit(2000)) as unknown as typeof contactsFirst;
  let contacts = contactsFirst;
  if (contacts.error) contacts = await contactCols('id, name, company, email, portal_client_id, billing_address, tags');
  if (contacts.error) contacts = await contactCols('id, name, company, email, portal_client_id, tags');

  // Lines and notes only exist once 039 is in.
  const recent = (columns: string) => db.from('portal_invoices').select(columns).order('created_at', { ascending: false }).limit(30);
  let invoices = await recent(`${INVOICE_COLUMNS}, line_items, notes, totals_only, deposit_cents, deposit_due_date, deposit_paid_at, balance_open, accepted_at, declined_at, decline_reason, installments, contract_hold_id`);
  if (invoices.error) invoices = await recent(`${INVOICE_COLUMNS}, line_items, notes, totals_only, deposit_cents, deposit_due_date, deposit_paid_at, balance_open, accepted_at, declined_at, decline_reason, installments`);
  if (invoices.error) invoices = await recent(`${INVOICE_COLUMNS}, line_items, notes, totals_only, deposit_cents, deposit_due_date, deposit_paid_at, balance_open, accepted_at, declined_at, decline_reason`);
  if (invoices.error) invoices = await recent(`${INVOICE_COLUMNS}, line_items, notes, totals_only, deposit_cents, deposit_due_date, deposit_paid_at, balance_open`);
  if (invoices.error) invoices = await recent(`${INVOICE_COLUMNS}, line_items, notes, totals_only`);
  if (invoices.error) invoices = await recent(`${INVOICE_COLUMNS}, line_items, notes`);
  if (invoices.error) invoices = await recent(INVOICE_COLUMNS);

  // Each portal client's projects, for the Project dropdown.
  const projectQuery = (columns: string) => db.from('portal_projects').select(columns).order('created_at', { ascending: false });
  let projects = await projectQuery('id, client_id, name, status, archived');
  if (projects.error) projects = await projectQuery('id, client_id, name, status');

  // Open deals too (a deal made before deal projects has no portal project).
  const dealQuery = (closed: boolean) => {
    const q = db.from('crm_deals').select('id, contact_id, title, stage').neq('stage', 'lost').order('updated_at', { ascending: false }).limit(2000);
    return closed ? q.is('closed_at', null) : q;
  };
  let deals = await dealQuery(true);
  if (deals.error) deals = await dealQuery(false);

  // Estimates that belong to a proposal (migration 050).
  const linked = await db.from('proposals').select('id, title, estimate_id, deposit_percent').not('estimate_id', 'is', null);

  return NextResponse.json({
    ok: true,
    data: {
      proposalLinks: linked.error ? [] : linked.data ?? [],
      projects: projects.data ?? [],
      deals: deals.data ?? [],
      ready: !estimates.error,
      estimates: estimates.data ?? [],
      invoices: invoices.data ?? [],
      clients: clients.data ?? [],
      contacts: contacts.data ?? [],
    },
  });
}

export async function POST(req: Request) {
  const auth = await requireAdmin(req);
  if (!auth.ok) return auth.response;

  const parsed = estimateSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return badRequest(parsed.error.issues[0]?.message ?? 'Invalid estimate');

  // The unique number is the guard if two saves race; try once more.
  // Pay over time (069): the payments add up to the total.
  if (parsed.data.payment_plan) {
    const problem = planProblem(parsed.data.payment_plan, estimateTotal(parsed.data.line_items));
    if (problem) return badRequest(problem);
  }
  let row = estimateRow(parsed.data);
  for (let attempt = 0; attempt < 3; attempt++) {
    const estimate_number = await nextEstimateNumber(auth.db);
    const { data, error } = await auth.db
      .from('estimates')
      .insert({ ...row, estimate_number })
      .select('*')
      .single();
    if (!error) {
      // Made from a phased estimate (migration 062): note it there, so the phases show as estimated.
      const from = parsed.data.from_phases;
      if (from) {
        const { data: src } = await auth.db.from('estimates').select('selection').eq('id', from.estimate_id).maybeSingle();
        if (src) {
          const sel = (src.selection ?? { tier: null, optional: [] }) as LineSelection;
          const made = [...(sel.made ?? []), { phases: from.phases, estimate_id: data.id, estimate_number: data.estimate_number }];
          const { error: linkErr } = await auth.db.from('estimates').update({ selection: { ...sel, made } }).eq('id', from.estimate_id);
          if (linkErr) console.error('[estimates] phase link not saved', from.estimate_id, linkErr.message);
        }
      }
      return NextResponse.json({ ok: true, data });
    }
    if (missingTotalsOnly(error.message)) { row = withoutTotalsOnly(row, error.message); continue; }
    if (missingEstimatesTable(error.message)) return badRequest('Run migration 039 in Supabase to save estimates.', 503);
    if (error.code !== '23505') return badRequest(error.message);
  }
  return badRequest('Could not number the estimate. Try again.');
}
