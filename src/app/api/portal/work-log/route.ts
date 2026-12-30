export const runtime = 'nodejs';

// The signed-in client's work log (migrations 089, 092): the entries Thrive
// shared, with their day, hours, pictures and links, for My Projects. Private
// entries never leave. Pictures come as one-hour signed links.

import { NextResponse } from 'next/server';
import { requirePortalClient } from '@/lib/portalAuth';
import { signLogFiles } from '@/lib/workLogFiles';
import type { WorkLogAttachment } from '@/lib/workLog';
import { planHoursFor } from '@/lib/monthlyPlans';

const BASE = 'id, project_id, worked_on, minutes, description, created_at';

export async function GET(req: Request) {
  const auth = await requirePortalClient(req);
  if (!auth.ok) return auth.response;
  const read = (cols: string) => auth.db.from('project_work_log').select(cols)
    .eq('client_id', auth.user.id).eq('shared', true)
    .order('worked_on', { ascending: false }).limit(1000);
  let { data, error } = await read(`${BASE}, attachments, progress`);
  if (error) ({ data, error } = await read(BASE)); // before 092
  const plans = await planHoursFor(auth.db, auth.user.id); // hours in their monthly plans (105)
  if (error) return NextResponse.json({ entries: [], plans });
  const entries = await signLogFiles(auth.db, (data ?? []) as unknown as { attachments?: WorkLogAttachment[] }[]);
  return NextResponse.json({ entries, plans });
}
