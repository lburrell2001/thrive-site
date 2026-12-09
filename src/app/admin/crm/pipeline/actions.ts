'use server';

// The pipeline's server actions. Every one is admin-only (asAdmin checks the
// sign-in first); the tables have RLS on with no policies, so nothing here can
// be read or written with the public key.

import { z } from 'zod';
import type { SupabaseClient } from '@supabase/supabase-js';
import { asAdmin, type ActionResult } from '@/lib/adminAction';
import { instagramField } from '@/lib/crmSchemas';
import { LEAD_STAGES } from '@/lib/leadStages';
import { loadPipeline, moveLead, type Pipeline } from '@/lib/leadPipeline';
import { normalizePhone } from '@/lib/phone';

type Creds = Record<string, string>;
const uuid = z.string().uuid();

function check<T>(schema: z.ZodType<T>, value: unknown): T {
  const r = schema.safeParse(value);
  if (!r.success) throw new Error(r.error.issues[0]?.message ?? 'Invalid request');
  return r.data;
}

async function saveContact(db: SupabaseClient, id: string, patch: Record<string, unknown>) {
  const { data, error } = await db.from('crm_contacts').update(patch).eq('id', id).select('id').maybeSingle();
  if (error) throw new Error(/notes|last_contacted_at/.test(error.message) ? 'Run migration 087 in Supabase first' : error.message);
  if (!data) throw new Error('That lead is gone');
}

export async function getPipeline(creds: Creds): Promise<ActionResult<Pipeline>> {
  return asAdmin(creds, (db) => loadPipeline(db));
}

export async function setLeadStage(creds: Creds, dealId: string, stage: string): Promise<ActionResult<null>> {
  return asAdmin(creds, async (db) => {
    await moveLead(db, check(uuid, dealId), check(z.enum(LEAD_STAGES), stage));
    return null;
  });
}

/** Their free check went out: dated, counted as contact, and a New lead moves to Checked. */
export async function markCheckSent(creds: Creds, dealId: string): Promise<ActionResult<null>> {
  return asAdmin(creds, async (db) => {
    const id = check(uuid, dealId), at = new Date().toISOString();
    const { data, error } = await db.from('crm_deals').update({ check_sent_at: at }).eq('id', id).select('contact_id, lead_stage').maybeSingle();
    if (error) throw new Error(/check_sent_at|lead_stage/.test(error.message) ? 'Run migration 087 in Supabase first' : error.message);
    if (!data) throw new Error('That lead is gone');
    // Someone who has already applied or booked doesn't go back a step.
    if (data.lead_stage === 'new' || data.lead_stage === 'nurture') await moveLead(db, id, 'checked');
    await saveContact(db, data.contact_id, { last_contacted_at: at });
    return null;
  });
}

export async function logContact(creds: Creds, contactId: string): Promise<ActionResult<null>> {
  return asAdmin(creds, async (db) => {
    await saveContact(db, check(uuid, contactId), { last_contacted_at: new Date().toISOString() });
    return null;
  });
}

export async function saveNotes(creds: Creds, contactId: string, notes: string): Promise<ActionResult<null>> {
  return asAdmin(creds, async (db) => {
    await saveContact(db, check(uuid, contactId), { notes: check(z.string().trim().max(10_000), notes) || null });
    return null;
  });
}

const leadSchema = z.object({
  name: z.string().trim().max(160),
  company: z.string().trim().max(160),
  email: z.string().trim().toLowerCase().max(200).refine((v) => !v || z.email().safeParse(v).success, 'Enter a valid email'),
  phone: z.string().trim().max(40),
  instagram: instagramField,
  source: z.string().trim().min(1, 'Choose where they came from').max(60),
  notes: z.string().trim().max(10_000),
}).refine((v) => v.name || v.company, 'Add their name or business');

/** A lead from a DM, event or referral. Someone already in the CRM is reused, never duplicated. */
export async function addLead(creds: Creds, input: unknown): Promise<ActionResult<{ contactId: string; dealId: string }>> {
  return asAdmin(creds, async (db) => {
    const f = check(leadSchema, input);
    const phone = normalizePhone(f.phone);
    if (f.phone && !phone) throw new Error('Enter a valid phone number, e.g. (555) 123-4567');

    let existing: { id: string; name: string; company: string | null } | null = null;
    for (const [col, v] of [['email', f.email], ['phone', phone], ['instagram', f.instagram]] as const) {
      if (!v || existing) continue;
      existing = (await db.from('crm_contacts').select('id, name, company').eq(col, v).limit(1).maybeSingle()).data;
    }
    if (existing) {
      const { data: open } = await db.from('crm_deals').select('id').eq('contact_id', existing.id).in('stage', ['lead', 'contacted', 'proposal']).limit(1);
      if (open?.length) throw new Error(`${existing.name || existing.company || 'They'} is already on the board`);
    }

    let contactId = existing?.id;
    if (!contactId) {
      const { data, error } = await db.from('crm_contacts').insert({
        name: f.name || f.company, company: f.company || null, email: f.email || null, phone, instagram: f.instagram, source: f.source, tags: [],
      }).select('id').single();
      if (error) throw new Error(error.message);
      contactId = data.id as string;
    }
    const { data: deal, error } = await db.from('crm_deals').insert({ contact_id: contactId, title: 'New project', stage: 'lead', source: f.source }).select('id').single();
    if (error) {
      if (!existing) await db.from('crm_contacts').delete().eq('id', contactId);
      throw new Error(error.message);
    }
    // Notes join the timeline, so an existing contact's own notes are never overwritten.
    if (f.notes) await db.from('crm_activities').insert({ contact_id: contactId, deal_id: deal.id, kind: 'note', body: f.notes, metadata: {} });
    return { contactId, dealId: deal.id as string };
  });
}
