export const runtime = 'nodejs';
export const maxDuration = 120;

import { NextResponse } from 'next/server';
import { badRequest, requireAdmin } from '@/lib/adminAuth';
import { runSiteAudit } from '@/lib/siteAudit';
import type { SiteAudit } from '@/lib/websiteCheck';

type Ctx = { params: Promise<{ id: string }> };

/** Run a contact's latest Website Check audit again. */
export async function POST(req: Request, { params }: Ctx) {
  const auth = await requireAdmin(req);
  if (!auth.ok) return auth.response;
  const { id } = await params;
  const { data, error } = await auth.db.from('contact_inquiries').select('id, site_audit')
    .eq('crm_contact_id', id).not('site_audit', 'is', null).order('created_at', { ascending: false }).limit(1).maybeSingle();
  if (error) return badRequest(error.message);
  const audit = data?.site_audit as SiteAudit | undefined;
  if (!data || !audit?.url) return badRequest('There’s no website to check');
  return NextResponse.json({ ok: true, data: await runSiteAudit(auth.db, data.id, audit) });
}
