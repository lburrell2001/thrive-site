// The fit score as a requirement (migration 085): nobody new becomes a
// prospect, lead or client, or moves forward, until they're scored. The 409
// carries code 'fit_required', which opens the score dialog (adminApi.ts →
// AdminWorkspace). What arrives by itself (inquiries, replies, payments) is
// never blocked; Home lists those to score. Before 085 nothing is required.

import 'server-only';
import { NextResponse } from 'next/server';
import type { SupabaseClient } from '@supabase/supabase-js';

/** Whether migration 085 is in. */
export async function fitReady(db: SupabaseClient): Promise<boolean> {
  const { error } = await db.from('crm_contacts').select('fit').limit(1);
  return !error;
}

/**
 * The refusal when someone isn't scored, or null to go ahead.
 *   enter    becoming a prospect, lead or client (existing clients are exempt)
 *   advance  moving along: only people added since 085
 */
export async function fitBlock(db: SupabaseClient, contactIds: string[], kind: 'enter' | 'advance'): Promise<NextResponse | null> {
  // An error means the columns aren't there yet.
  const { data, error } = await db.from('crm_contacts')
    .select('id, name, company, email, portal_client_id, fit_required')
    .in('id', contactIds).is('fit', null);
  if (error || !data?.length) return null;

  const older = data.filter((c) => !c.fit_required);
  let exempt = new Set(older.map((c) => c.id));
  if (kind === 'enter' && older.length) {
    const { data: won } = await db.from('crm_deals').select('contact_id').eq('stage', 'won').in('contact_id', older.map((c) => c.id));
    const clients = new Set((won ?? []).map((d) => d.contact_id));
    exempt = new Set(older.filter((c) => c.portal_client_id || clients.has(c.id)).map((c) => c.id));
  }
  const missing = data.filter((c) => !exempt.has(c.id));
  if (!missing.length) return null;
  const first = missing[0];
  const more = missing.length > 1 ? ` (and ${missing.length - 1} more)` : '';
  return NextResponse.json({
    error: `Score ${first.name || first.company || first.email || 'them'}${more} against the fit filter first`,
    code: 'fit_required',
    contact_id: first.id,
  }, { status: 409 });
}
