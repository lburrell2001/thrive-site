export const runtime = 'nodejs';

import { NextResponse, after } from 'next/server';
import { Resend } from 'resend';
import { z } from 'zod';
import type { SupabaseClient } from '@supabase/supabase-js';
import { ASK, INVESTMENTS, PAGES, TIMELINES, answerText, recommendPackage, scoreApplication, type ApplyAnswers } from '@/lib/application';
import { applyKind, isUuid } from '@/lib/applyRepo';
import { brandEmail, button, panel, rows } from '@/lib/emailLayout';
import { FIT_SIGNALS, ROUTE_LABEL, fitRoute, fitTotal, ownScore, type Fit } from '@/lib/fitScore';
import { attributionFor, type AttributionInput } from '@/lib/inquiryAttribution';
import { advanceLead } from '@/lib/leadPipeline';
import { allow } from '@/lib/rateLimit';
import { SITE_URL } from '@/lib/seo';
import { supabaseService } from '@/lib/supabaseService';
import type { SiteAudit } from '@/lib/websiteCheck';

const SEND_TO = 'hello@thrivecreativestudios.org';
const keys = <T extends object>(o: T) => Object.keys(o) as [Extract<keyof T, string>, ...Extract<keyof T, string>[]];
const text = (max = 3000) => z.string().trim().min(1, 'Answer every question').max(max);
const pick = 'Answer every question';

const schema = z.object({
  contact: z.string().nullish(),
  name: z.string().trim().max(120).default(''),
  email: z.string().trim().toLowerCase().max(200).default(''),
  attribution: z.unknown().optional(),
  answers: z.object({
    runs_it: z.boolean(pick), story: text(), sells: text(), not_working: text(), bold: z.boolean(pick),
    location: text(200), timeline: z.enum(keys(TIMELINES), pick), investment: z.enum(keys(INVESTMENTS), pick),
    pages: z.enum(keys(PAGES), pick).optional(), needs_booking: z.boolean(pick).optional(),
  }),
});

/**
 * An application: scored, saved as the contact's fit score, and told to hello@.
 * The answer says only where to go next, never the score or the package.
 */
export async function POST(req: Request) {
  const parsed = schema.safeParse(await req.json().catch(() => null));
  const fail = (error: string, status = 400) => NextResponse.json({ error }, { status });
  if (!parsed.success) return fail(parsed.error.issues[0]?.message ?? 'Invalid request');
  const db = supabaseService as unknown as SupabaseClient;
  if (!(await allow(db, req, 'apply', 5, 10 * 60_000))) return fail('Too many tries. Please try again in a few minutes.', 429);

  // Who's applying: the contact in their link, or the name and email they typed.
  type Who = { id: string; name: string; company: string | null; email: string | null; tags: string[] | null };
  const COLS = 'id, name, company, email, tags';
  let who: Who | null = null;
  if (isUuid(parsed.data.contact)) who = (await db.from('crm_contacts').select(COLS).eq('id', parsed.data.contact).maybeSingle()).data as Who | null;
  if (!who) {
    if (!parsed.data.name || !z.string().email().safeParse(parsed.data.email).success) return fail('Add your name and a valid email');
    who = (await db.from('crm_contacts').select(COLS).eq('email', parsed.data.email).limit(1).maybeSingle()).data as Who | null;
  }

  const kind = who ? await applyKind(db, who.id) : 'brand';
  const answers: ApplyAnswers = { ...parsed.data.answers };
  if (kind === 'website') { if (answers.pages === undefined || answers.needs_booking === undefined) return fail('Answer every question'); }
  else { delete answers.pages; delete answers.needs_booking; }

  // Their Website Check answers (086).
  let check: SiteAudit['form'] | null = null;
  if (who && kind === 'website') {
    const { data } = await db.from('contact_inquiries').select('site_audit').eq('crm_contact_id', who.id).not('site_audit', 'is', null).order('created_at', { ascending: false }).limit(1).maybeSingle();
    check = (data?.site_audit as SiteAudit | undefined)?.form ?? null;
  }
  const pkg = kind === 'website' ? recommendPackage(answers, check?.no_site ?? false) : null;
  const fit: Fit = {
    ...scoreApplication(answers, kind, check?.goal === 'get_bookings'),
    fit_source: 'application', guesses: [], auto_no: [], offer: null, note: '',
    application: { kind, at: new Date().toISOString(), answers, package: pkg },
  };
  const total = fitTotal(fit);
  const route = fitRoute(fit);
  const asked = (Object.keys(ASK) as (keyof ApplyAnswers)[]).filter((k) => answers[k] !== undefined);
  const transcript = asked.map((k) => `${ASK[k]}\n${answerText(k, answers)}`).join('\n\n');

  // The inquiry puts it on their timeline and joins (or opens) their deal.
  const attribution = await attributionFor(db, parsed.data.attribution as AttributionInput | undefined, req.headers.get('host'));
  const { data: inquiry, error } = await db.from('contact_inquiries').insert({
    name: who?.name || parsed.data.name || who?.company || 'Applicant', email: who?.email ?? parsed.data.email,
    project_type: 'Application', timeline: TIMELINES[answers.timeline], budget: INVESTMENTS[answers.investment],
    message: transcript, status: 'new', user_agent: req.headers.get('user-agent'),
    ...(who ? { crm_contact_id: who.id } : {}), ...(attribution ?? {}),
  }).select('id, crm_contact_id, crm_deal_id').single();
  if (error || !inquiry?.crm_contact_id) {
    console.error('[apply]', error?.message);
    return fail('Something went wrong. Please try again.', 500);
  }

  const contactId = inquiry.crm_contact_id as string;
  const tag = { warm: null, nurture: 'nurture', pass: 'not-fit' }[route];
  const tags = [...(who?.tags ?? []).filter((t) => t !== 'nurture' && t !== 'not-fit'), ...(tag ? [tag] : [])];
  // The application's score replaces one Lauren gave them; hers is kept under it.
  const { data: before } = await db.from('crm_contacts').select('fit').eq('id', contactId).maybeSingle();
  const estimate = ownScore(before?.fit as Fit | null | undefined);
  if (estimate) fit.estimate = estimate;
  const { error: fitError } = await db.from('crm_contacts').update({ fit, fit_scored_at: new Date().toISOString(), tags }).eq('id', contactId);
  if (fitError) console.error('[apply] score not saved', fitError.message);
  if (pkg && inquiry.crm_deal_id) {
    const { error: pkgError } = await db.from('crm_deals').update({ recommended_package: pkg }).eq('id', inquiry.crm_deal_id);
    if (pkgError) console.error('[apply] package not saved', pkgError.message);
  }

  await advanceLead(db, inquiry.crm_deal_id, 'applied');

  const name = who?.name || parsed.data.name || who?.company || 'Someone';
  after(async () => {
    const apiKey = process.env.RESEND_API_KEY, from = process.env.CONTACT_NOTIFY_FROM;
    if (!apiKey || !from) return;
    const subject = `Application: ${name} scored ${total}/10 (${ROUTE_LABEL[route]})`;
    const lines = [
      { label: 'Score', value: `${total}/10 · ${ROUTE_LABEL[route]}${fit.capped ? ' · capped at 3 (under $800)' : ''}` },
      ...FIT_SIGNALS.map((x) => ({ label: x.label, value: `${fit.scores[x.key]}/${x.max}` })),
      ...(pkg ? [{ label: 'Recommended', value: pkg }] : []),
    ];
    const href = `${SITE_URL}/admin?contact=${contactId}`;
    const { error: mailError } = await new Resend(apiKey).emails.send({
      from, to: SEND_TO, subject,
      ...(who?.email || parsed.data.email ? { replyTo: who?.email ?? parsed.data.email } : {}),
      text: `${lines.map((l) => `${l.label}: ${l.value}`).join('\n')}\n\n${transcript}\n\n${href}`,
      html: brandEmail({ title: subject, preheader: `${total}/10`, heading: `${total}/10`, body: [rows([{ label: 'Name', value: name }, ...lines]), panel(transcript), button(href, 'Open in the CRM')].join('\n') }),
    }).catch((e) => ({ error: e }));
    if (mailError) console.error('[apply] email', mailError);
  });

  return NextResponse.json({ ok: true, next: { warm: 'book', nurture: 'nurture', pass: 'thanks' }[route] });
}
