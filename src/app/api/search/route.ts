export const runtime = 'nodejs';

// ⌘K's record search: invoices, estimates, projects and proposals by number,
// name or client (people are searched in the browser from the contact list).

import { NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/adminAuth';

type Hit = { kind: 'invoice' | 'estimate' | 'project' | 'proposal'; id: string; title: string; sub: string; href: string };

/** "in_progress" → "In progress". */
const human = (v: string | null | undefined) => (v ? v.replace(/_/g, ' ').replace(/^\w/, (c) => c.toUpperCase()) : '');
const money = (cents: number) => `$${(cents / 100).toLocaleString('en-US', { maximumFractionDigits: 2 })}`;

export async function GET(req: Request) {
  const auth = await requireAdmin(req);
  if (!auth.ok) return auth.response;
  const db = auth.db;
  // Letters, digits, spaces and - only: it goes into PostgREST's or() filter.
  const q = (new URL(req.url).searchParams.get('q') ?? '').replace(/[^\p{L}\p{N} -]/gu, ' ').trim().slice(0, 60);
  if (q.length < 2) return NextResponse.json({ ok: true, data: [] });
  const like = `%${q}%`;

  // Clients whose name matches, so "Maria" finds her invoices and projects too.
  const { data: clients } = await db.from('portal_clients').select('id, full_name, company_name')
    .or(`full_name.ilike.${like},company_name.ilike.${like}`).limit(20);
  const clientIds = (clients ?? []).map((c) => c.id as string);
  const byClient = (col: string) => (clientIds.length ? `,${col}.in.(${clientIds.join(',')})` : '');

  const [inv, est, proj, prop] = await Promise.all([
    db.from('portal_invoices').select('id, client_id, invoice_number, project_name, amount_cents, status')
      .or(`invoice_number.ilike.${like},project_name.ilike.${like}${byClient('client_id')}`).order('created_at', { ascending: false }).limit(6),
    db.from('estimates').select('id, estimate_number, title, client_name, total_cents, status')
      .or(`estimate_number.ilike.${like},title.ilike.${like},client_name.ilike.${like}${byClient('portal_client_id')}`).order('created_at', { ascending: false }).limit(6),
    db.from('portal_projects').select('id, client_id, name, status, progress')
      .or(`name.ilike.${like}${byClient('client_id')}`).order('created_at', { ascending: false }).limit(6),
    db.from('proposals').select('id, title, status, total_cents, proposal_clients ( name, company )')
      .ilike('title', like).order('updated_at', { ascending: false }).limit(6),
  ]);

  // Client names for the rows that only carry a client id.
  const ids = [...new Set([...(inv.data ?? []), ...(proj.data ?? [])].map((r) => r.client_id as string))].filter((id) => !clientIds.includes(id));
  const { data: more } = ids.length ? await db.from('portal_clients').select('id, full_name, company_name').in('id', ids) : { data: [] };
  const nameOf = new Map([...(clients ?? []), ...(more ?? [])].map((c) => [c.id as string, (c.company_name as string) || (c.full_name as string)]));

  const hits: Hit[] = [
    ...(inv.data ?? []).map((r) => ({ kind: 'invoice' as const, id: r.id, title: `${r.invoice_number} · ${money(r.amount_cents)}`,
      sub: [nameOf.get(r.client_id), r.project_name, r.status === 'paid' ? 'Paid' : 'Unpaid'].filter(Boolean).join(' · '), href: `/admin/invoices/${r.id}` })),
    ...(est.data ?? []).map((r) => ({ kind: 'estimate' as const, id: r.id, title: `${r.estimate_number}${r.title ? ` · ${r.title}` : ''}`,
      sub: [r.client_name, money(r.total_cents ?? 0), human(r.status)].filter(Boolean).join(' · '), href: `/admin/invoices?estimate=${r.id}` })),
    ...(proj.data ?? []).map((r) => ({ kind: 'project' as const, id: r.id, title: r.name,
      sub: [nameOf.get(r.client_id), `${r.progress ?? 0}%`, human(r.status)].filter(Boolean).join(' · '), href: `/admin/projects/${r.id}` })),
    ...(prop.data ?? []).map((r) => {
      const c = r.proposal_clients as unknown as { name: string; company: string | null } | null;
      return { kind: 'proposal' as const, id: r.id, title: r.title, sub: [c?.company || c?.name, money(r.total_cents ?? 0), human(r.status)].filter(Boolean).join(' · '), href: `/admin/crm/proposals/${r.id}/edit` };
    }),
  ];
  return NextResponse.json({ ok: true, data: hits });
}
