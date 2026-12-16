export const runtime = 'nodejs';

// The signed-in client's work log (migration 089): the entries Thrive shared,
// with their day and hours, for My Projects. Private entries never leave.

import { NextResponse } from 'next/server';
import { requirePortalClient } from '@/lib/portalAuth';

export async function GET(req: Request) {
  const auth = await requirePortalClient(req);
  if (!auth.ok) return auth.response;
  const { data, error } = await auth.db.from('project_work_log')
    .select('id, project_id, worked_on, minutes, description, created_at')
    .eq('client_id', auth.user.id).eq('shared', true)
    .order('worked_on', { ascending: false }).limit(1000);
  if (error) return NextResponse.json({ entries: [] });
  return NextResponse.json({ entries: data ?? [] });
}
