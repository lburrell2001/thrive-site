export const runtime = 'nodejs';

// One invoice with everything around it, for its page (/admin/invoices/[id]):
// who it's for (portal client and CRM contact), its deal and project, the
// contract it waits on, every reminder sent about it and the portal's log
// lines that name it. Actions go through the /api/admin invoice actions.

import { NextResponse } from 'next/server';
import { badRequest, requireAdmin } from '@/lib/adminAuth';

export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireAdmin(req);
  if (!auth.ok) return auth.response;
  const db = auth.db;
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) return badRequest('Invoice not found');

  const { data: invoice } = await db.from('portal_invoices').select('*').eq('id', id).maybeSingle();
  if (!invoice) return NextResponse.json({ error: 'Invoice not found' }, { status: 404 });

  const key = (v: string | null | undefined) => (v ?? '').trim().toLowerCase();
  const [client, contact, projects, reminders, activity, contract, deal] = await Promise.all([
    db.from('portal_clients').select('id, full_name, company_name, billing_address').eq('id', invoice.client_id).maybeSingle(),
    db.from('crm_contacts').select('id, name, email').eq('portal_client_id', invoice.client_id).limit(1).maybeSingle(),
    db.from('portal_projects').select('id, name, crm_deal_id, archived').eq('client_id', invoice.client_id),
    db.from('client_reminders').select('id, created_at, email_status, email_to, sms_status, note, subject').eq('target_type', 'invoice').eq('target_id', id)
      .order('created_at', { ascending: false }).limit(50).then((r) => (r.error ? { data: [] } : r)),
    db.from('portal_activity').select('id, text, created_at').eq('client_id', invoice.client_id).ilike('text', `%${invoice.invoice_number}%`)
      .order('created_at', { ascending: false }).limit(50),
    invoice.contract_hold_id
      ? db.from('contracts').select('id, status, title, sent_at, signed_at').eq('id', invoice.contract_hold_id).maybeSingle()
      : Promise.resolve({ data: null }),
    invoice.crm_deal_id
      ? db.from('crm_deals').select('id, title, stage, closed_at').eq('id', invoice.crm_deal_id).maybeSingle()
      : Promise.resolve({ data: null }),
  ]);
  const projectRows = (projects.data ?? []) as { id: string; name: string; crm_deal_id: string | null; archived: boolean | null }[];
  const project = projectRows.find((p) => invoice.crm_deal_id && p.crm_deal_id === invoice.crm_deal_id)
    ?? projectRows.find((p) => key(p.name) && key(p.name) === key(invoice.project_name)) ?? null;
  // The estimate it was made from (estimates.invoice_id, migration 039).
  const { data: estimate } = await db.from('estimates').select('id, estimate_number').eq('invoice_id', id).limit(1).maybeSingle();

  return NextResponse.json({
    ok: true,
    data: {
      invoice,
      client: client.data,
      contact_id: contact.data?.id ?? null,
      deal: deal.data,
      project: project ? { id: project.id, name: project.name } : null,
      estimate: estimate ?? null,
      contract: contract.data,
      reminders: reminders.data ?? [],
      activity: activity.data ?? [],
    },
  });
}
