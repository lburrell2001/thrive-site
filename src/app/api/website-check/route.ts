export const runtime = 'nodejs';
// PageSpeed can take over a minute; it runs after the visitor has their answer.
export const maxDuration = 120;

import { NextResponse, after } from 'next/server';
import { z } from 'zod';
import type { SupabaseClient } from '@supabase/supabase-js';
import { tellLauren } from '@/lib/agencyNotify';
import { attributionFor, type AttributionInput } from '@/lib/inquiryAttribution';
import { cleanAnonId, trackConversion } from '@/lib/opinly';
import { allow } from '@/lib/rateLimit';
import { SITE_URL } from '@/lib/seo';
import { normalizeSiteUrl, runSiteAudit } from '@/lib/siteAudit';
import { supabaseService } from '@/lib/supabaseService';
import { GOALS, WEBSITE_CHECK, type Goal, type SiteAudit } from '@/lib/websiteCheck';

const schema = z.object({
  name: z.string().trim().min(1, 'Add your name').max(120),
  email: z.string().trim().toLowerCase().max(200).email('Add a valid email'),
  company: z.string().trim().min(1, 'Add your business name').max(160),
  url: z.string().trim().max(300).default(''),
  no_site: z.boolean().default(false),
  sells: z.string().trim().min(1, 'Tell us what you sell').max(1000),
  goal: z.enum(Object.keys(GOALS) as [Goal, ...Goal[]], 'Pick the main thing your site should do'),
  heard: z.string().trim().max(200).default(''),
  pageUrl: z.string().max(500).nullish(),
  referrer: z.string().max(500).nullish(),
  attribution: z.unknown().optional(),
  opinlyAnonId: z.unknown().optional(),
});

/** A Website Check request: an inquiry like any other, plus an automatic look at their site. */
export async function POST(req: Request) {
  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message ?? 'Invalid request' }, { status: 400 });
  const f = parsed.data;
  const url = f.no_site || !f.url ? null : normalizeSiteUrl(f.url);
  if (f.url && !f.no_site && !url) return NextResponse.json({ error: 'That doesn’t look like a website address. Try something like yourbusiness.com.' }, { status: 400 });

  const db = supabaseService as unknown as SupabaseClient;
  if (!(await allow(db, req, 'contact', 5, 10 * 60_000))) return NextResponse.json({ error: 'Too many messages. Please try again in a few minutes.' }, { status: 429 });

  const audit: SiteAudit = {
    form: { no_site: f.no_site, sells: f.sells, goal: f.goal, heard: f.heard },
    url, status: url ? 'running' : 'none', at: new Date().toISOString(),
  };
  const message = [
    `Website: ${url ?? (f.no_site ? 'None yet' : 'Not given')}`,
    `Sells: ${f.sells}`,
    `Main goal: ${GOALS[f.goal]}`,
    f.heard && `Found us: ${f.heard}`,
  ].filter(Boolean).join('\n');
  const attribution = await attributionFor(db, f.attribution as AttributionInput | undefined, req.headers.get('host'));
  const row = {
    name: f.name, email: f.email, company: f.company, project_type: WEBSITE_CHECK, message, status: 'new',
    user_agent: req.headers.get('user-agent'), referrer: f.referrer || null, page_url: f.pageUrl || null, ...(attribution ?? {}),
  };
  const insert = (r: Record<string, unknown>) => db.from('contact_inquiries').insert(r).select('id, crm_contact_id').single();
  let { data: saved, error } = await insert({ ...row, site_audit: audit });
  // Before migration 086: the lead matters more than the audit.
  if (error && /site_audit/.test(error.message)) ({ data: saved, error } = await insert(row));
  if (error || !saved) {
    console.error('[website check]', error?.message);
    return NextResponse.json({ error: 'Something went wrong. Please try again.' }, { status: 500 });
  }

  const { id, crm_contact_id: contactId } = saved as { id: string; crm_contact_id: string | null };
  if (url && contactId) await db.from('crm_contacts').update({ website: url }).eq('id', contactId).is('website', null);

  after(() => Promise.all([
    url ? runSiteAudit(db, id, audit) : null,
    tellLauren(
      `Website Check: ${f.company} (${f.name})`,
      `${f.name} at ${f.company} asked for a Website Check. Send it within 3 business days.\n\nEmail: ${f.email}\n${message}\n\nScorecard: ${SITE_URL}/admin?contact=${contactId ?? ''}`,
      `Website Check from ${f.name}, ${f.company}: ${url ?? 'no site yet'}`,
    ),
    trackConversion('generate_lead', { anonId: cleanAnonId(f.opinlyAnonId), email: f.email }, { form: 'website_check', project_type: WEBSITE_CHECK, source: attribution?.source ?? null }, `inquiry-${id}`),
  ]));
  return NextResponse.json({ ok: true });
}
