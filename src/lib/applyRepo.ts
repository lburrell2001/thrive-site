import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { ApplyKind } from './application';
import { COLOR_CHECK, WEBSITE_CHECK } from './websiteCheck';

export const isUuid = (v: unknown): v is string => typeof v === 'string' && /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(v);

/** Which check they came through: the latest one they took. */
export async function applyKind(db: SupabaseClient, contactId: string): Promise<ApplyKind> {
  const { data } = await db.from('contact_inquiries').select('project_type').eq('crm_contact_id', contactId)
    .in('project_type', [WEBSITE_CHECK, COLOR_CHECK]).order('created_at', { ascending: false }).limit(1).maybeSingle();
  return data?.project_type === WEBSITE_CHECK ? 'website' : 'brand';
}
