import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { generateDueInvoices } from '@/lib/invoiceHelpers';
import { sendAutopayNotices } from '@/lib/autopayRepo';
import { closeEndedRetainers } from '@/lib/dealClose';
import { cronAuthorized } from '@/lib/safeEquals';

function getAdminClient() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error('Missing Supabase service env vars');
  return createClient(url, key, { auth: { persistSession: false } });
}

function unauthorized() {
  return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
}

async function isPortalAdmin(req: NextRequest): Promise<boolean> {
  const auth = req.headers.get('Authorization') ?? '';
  const token = auth.startsWith('Bearer ') ? auth.slice(7) : '';
  if (!token) return false;
  const admin = getAdminClient();
  const { data: { user } } = await admin.auth.getUser(token);
  if (!user) return false;
  const { data } = await admin.from('portal_clients').select('role').eq('id', user.id).single();
  return data?.role === 'admin';
}


// GET — used by Vercel Cron (sends Authorization: Bearer ${CRON_SECRET}).
export async function GET(req: NextRequest) {
  if (!cronAuthorized(req)) return unauthorized();
  const db = getAdminClient();
  // First: retainers whose contract is over close, which stops their recurring invoices.
  const closedRetainers = await closeEndedRetainers(db).catch(() => 0);
  // Automatic payments (104): the "coming up" emails. Charging itself is /api/cron/autopay.
  const notices = await sendAutopayNotices(db).catch(() => 0);
  const result = { ...(await generateDueInvoices(db)), closedRetainers, notices };
  return NextResponse.json(result);
}

// POST — portal admin session OR cron secret.
export async function POST(req: NextRequest) {
  const ok = (await isPortalAdmin(req)) || cronAuthorized(req);
  if (!ok) return unauthorized();
  const db = getAdminClient();
  // First: retainers whose contract is over close, which stops their recurring invoices.
  const closedRetainers = await closeEndedRetainers(db).catch(() => 0);
  const result = { ...(await generateDueInvoices(db)), closedRetainers };
  return NextResponse.json(result);
}
