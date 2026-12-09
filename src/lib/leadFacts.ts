// What the pipeline board and the contact panel know about a lead beyond the
// deal: which free check they asked for, where they came from, and when Lauren
// last reached them. Put together from the tables that already record it.

import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import { COLOR_CHECK, WEBSITE_CHECK } from './websiteCheck';
import type { Magnet } from './leadStages';

export interface LeadFacts {
  magnet: Magnet | null;
  /** How they found us, in their own words. */
  heard: string | null;
  /** How their browser first reached the site. */
  site: string | null;
  last_contact_at: string | null;
}

/** Facts by contact id; for everyone, or one contact. */
export async function leadFacts(db: SupabaseClient, only?: string): Promise<Map<string, LeadFacts>> {
  const facts = new Map<string, LeadFacts>();
  const of = (id: string) => {
    let f = facts.get(id);
    if (!f) facts.set(id, (f = { magnet: null, heard: null, site: null, last_contact_at: null }));
    return f;
  };
  const now = Date.now();
  const touch = (id: string | null | undefined, at: string | null | undefined) => {
    if (!id || !at || (only && id !== only)) return;
    const t = Date.parse(at);
    if (!(t <= now)) return;
    const f = of(id);
    if (!f.last_contact_at || t > Date.parse(f.last_contact_at)) f.last_contact_at = at;
  };
  const rows = async (table: string, cols: string, by: string, order: string) => {
    let q = db.from(table).select(cols).not(by, 'is', null).order(order, { ascending: false });
    if (only) q = q.eq(by, only);
    const { data } = await q;
    return (data ?? []) as unknown as Record<string, string | null>[];
  };

  const [people, inquiries, acts, emails, outlook, bookings, recipients, reminders, proposals] = await Promise.all([
    db.from('crm_contacts').select('*').then(({ data }) => (data ?? []) as { id: string; portal_client_id: string | null; last_contacted_at?: string | null }[]),
    rows('contact_inquiries', '*', 'crm_contact_id', 'created_at'),
    db.from('crm_activities').select('contact_id, kind, metadata, created_at').in('kind', ['call', 'text', 'dm', 'meeting', 'email']).order('created_at', { ascending: false }).then((r) => r.data ?? []),
    rows('prospect_emails', 'contact_id, status, sent_at', 'contact_id', 'sent_at'),
    rows('outlook_sent', 'contact_id, sent_at', 'contact_id', 'sent_at'),
    rows('bookings', 'crm_contact_id, status, starts_at', 'crm_contact_id', 'starts_at'),
    db.from('proposal_clients').select('id, crm_contact_id').then((r) => r.data ?? []),
    db.from('client_reminders').select('target_type, target_id, portal_client_id, proposal_client_id, email_status, sms_status, created_at').order('created_at', { ascending: false }).then((r) => r.data ?? []),
    db.from('proposals').select('client_id, sent_at').not('sent_at', 'is', null).then((r) => r.data ?? []),
  ]);

  // Newest first: the latest check is their magnet; the first inquiry says how they found us.
  for (const i of inquiries) {
    const f = of(i.crm_contact_id!);
    if (!f.magnet) f.magnet = i.project_type === WEBSITE_CHECK ? 'website' : i.project_type === COLOR_CHECK ? 'brand' : null;
    const heard = (i.site_audit as unknown as { form?: { heard?: string } } | null)?.form?.heard;
    if (heard) f.heard = heard;
    if (i.first_source || i.source) f.site = i.first_source || i.source;
  }

  for (const p of people) touch(p.id, p.last_contacted_at);
  for (const a of acts) {
    // Their message, or a missed call, isn't Lauren reaching them.
    const m = (a.metadata ?? {}) as { direction?: string; outcome?: string };
    if (m.direction === 'received' || (m.direction === 'inbound' && m.outcome !== 'connected')) continue;
    touch(a.contact_id, a.created_at);
  }
  for (const e of emails) if (e.status === 'sent') touch(e.contact_id, e.sent_at);
  for (const o of outlook) touch(o.contact_id, o.sent_at);
  for (const b of bookings) if (b.status === 'confirmed') touch(b.crm_contact_id, b.starts_at);
  const byPortal = new Map(people.filter((p) => p.portal_client_id).map((p) => [p.portal_client_id, p.id]));
  const byRecipient = new Map(recipients.map((r) => [r.id, r.crm_contact_id as string | null]));
  for (const r of reminders) {
    if (r.email_status !== 'sent' && r.sms_status !== 'sent') continue;
    touch(r.target_type === 'crm_contact' ? r.target_id : byPortal.get(r.portal_client_id) ?? byRecipient.get(r.proposal_client_id), r.created_at);
  }
  for (const p of proposals) touch(byRecipient.get(p.client_id), p.sent_at);
  return facts;
}
