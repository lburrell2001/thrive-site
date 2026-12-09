import type { Metadata } from 'next';
import type { SupabaseClient } from '@supabase/supabase-js';
import { applyKind, isUuid } from '@/lib/applyRepo';
import { supabaseService } from '@/lib/supabaseService';
import Shell from '../_site/Shell';
import ApplyView from '../_site/apply/ApplyView';

export const metadata: Metadata = { title: 'Work With Us', robots: { index: false } };

// ?contact=<id> says who's applying; nothing about them is shown. Without a
// real one, the form asks for a name and email.
export default async function ApplyPage({ searchParams }: { searchParams: Promise<{ contact?: string | string[] }> }) {
  const { contact } = await searchParams;
  const db = supabaseService as unknown as SupabaseClient;
  let id: string | null = null;
  if (isUuid(contact)) id = (await db.from('crm_contacts').select('id').eq('id', contact).maybeSingle()).data?.id ?? null;
  return (
    <Shell>
      <ApplyView contact={id} kind={id ? await applyKind(db, id) : 'brand'} />
    </Shell>
  );
}
