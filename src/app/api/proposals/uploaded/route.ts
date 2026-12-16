export const runtime = 'nodejs';

// Proposals uploaded as PDFs to a client's portal (portal_proposals), for the
// Proposals list beside the builder ones: name, client, their person, status.

import { NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/adminAuth';

export async function GET(req: Request) {
  const auth = await requireAdmin(req);
  if (!auth.ok) return auth.response;
  const db = auth.db;
  const { data, error } = await db.from('portal_proposals')
    .select('id, client_id, project_id, name, status, created_at, portal_clients ( full_name, company_name )')
    .order('created_at', { ascending: false }).limit(200);
  if (error) return NextResponse.json({ ok: true, data: [] });
  const ids = [...new Set((data ?? []).map((r) => r.client_id))];
  const { data: contacts } = ids.length
    ? await db.from('crm_contacts').select('id, portal_client_id').in('portal_client_id', ids)
    : { data: [] };
  const contactOf = new Map((contacts ?? []).map((c) => [c.portal_client_id as string, c.id as string]));
  return NextResponse.json({
    ok: true,
    data: (data ?? []).map((r) => {
      const c = r.portal_clients as unknown as { full_name: string; company_name: string } | null;
      return {
        id: r.id, name: r.name, status: r.status === 'signed' ? 'signed' : 'pending', created_at: r.created_at,
        project_id: r.project_id, client: c?.company_name || c?.full_name || 'Client', contact_id: contactOf.get(r.client_id) ?? null,
      };
    }),
  });
}
