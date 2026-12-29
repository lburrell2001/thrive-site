// "Book a call": reading availability, taking a booking, cancelling one.
//
// A booking is also written as a contact_inquiries row, so the CRM
// triggers attach it to a contact and deal exactly as they do for the
// contact form, and analytics counts it as an inquiry with its source.
// Both sides get an email with a calendar invite (.ics).
//
// Times that are busy on Lauren's Outlook calendar are never offered: the
// slot list reads the calendar mirror (calendar_events, synced every 5
// minutes), and taking a booking re-checks that one slot live in Outlook.

import 'server-only';
import { addBookingToCalendar, removeBookingFromCalendar } from './bookingCalendar';
import { randomBytes } from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import { Resend } from 'resend';
import { brandEmail, button as emailButton, paragraph, rows, signoff } from '@/lib/emailLayout';
import { z } from 'zod';
import { formatPhone, normalizePhone } from '@/lib/phone';
import { attributionFor, type AttributionInput } from '@/lib/inquiryAttribution';
import { SERVICE_SEO, type ServiceSlug } from '@/lib/serviceSeo';
import { advanceLead } from '@/lib/leadPipeline';
import { textAgency } from '@/lib/sms';
import { calendarBusy, type CalendarBusy } from '@/lib/calendarEvents';
import { liveBusy } from '@/lib/outlookCalendar';
import { loadConnection, outlookConfigured } from '@/lib/outlook';
import {
  WEEKDAYS,
  describeTime,
  localDate,
  openSlots,
  zonedToUtc,
  type Blackout,
  type Busy,
  type BookingSettings,
  type DaySlots,
} from '@/lib/bookingTime';

export class BookingError extends Error {}

const SERVICE_SLUGS = Object.keys(SERVICE_SEO) as [ServiceSlug, ...ServiceSlug[]];
const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use 24-hour times like 09:30');

export const settingsSchema = z.object({
  enabled: z.boolean(),
  title: z.string().trim().min(3).max(80),
  duration_minutes: z.number().int().min(10).max(120),
  buffer_minutes: z.number().int().min(0).max(120),
  min_notice_hours: z.number().int().min(0).max(336),
  max_days_ahead: z.number().int().min(1).max(90),
  // Partial: days left out are simply unavailable.
  weekly_hours: z.partialRecord(
    z.enum(WEEKDAYS),
    z.array(z.object({ start: time, end: time }).refine((w) => w.start < w.end, 'Each block must end after it starts')).max(4),
  ),
  meeting_link: z.string().trim().url('Enter a full link, e.g. https://meet.google.com/…').nullable().or(z.literal('').transform(() => null)),
  meeting_note: z.string().trim().max(300),
  calendar_mailbox: z.string().trim().toLowerCase().email().nullable().or(z.literal('').transform(() => null)),
}).partial();

export const bookSchema = z.object({
  starts_at: z.string().datetime(),
  name: z.string().trim().min(1, 'Add your name').max(120),
  email: z.string().trim().toLowerCase().email('Enter a valid email'),
  company: z.string().trim().max(160).optional().transform((v) => v || null),
  phone: z.string().trim().max(40).optional().transform((v) => v || null),
  service_slug: z.enum(SERVICE_SLUGS).nullish(),
  notes: z.string().trim().max(2000).optional().transform((v) => v || null),
  visitor_tz: z.string().max(64).optional(),
  attribution: z.unknown().optional(),
  // Honeypot: a real visitor never fills this in.
  website: z.string().max(0, 'Please leave that field empty').optional(),
});

export async function loadSettings(db: SupabaseClient): Promise<BookingSettings> {
  const { data, error } = await db.from('booking_settings').select('*').eq('id', 1).single();
  if (error || !data) throw new BookingError('Booking is not set up yet');
  return data as BookingSettings;
}

/**
 * Calendar events as blocks on the studio clock. An all-day event (out of
 * office, a trip) blocks its whole days in the studio's time zone, whatever
 * zone Outlook reported it in.
 */
function calendarBlocks(events: CalendarBusy[], timeZone: string): Busy[] {
  return events.map((e) => e.is_all_day
    ? {
        starts_at: new Date(zonedToUtc(e.starts_at.slice(0, 10), '00:00', timeZone)).toISOString(),
        ends_at: new Date(zonedToUtc(e.ends_at.slice(0, 10), '00:00', timeZone)).toISOString(),
      }
    : { starts_at: e.starts_at, ends_at: e.ends_at });
}

export async function availability(db: SupabaseClient): Promise<{ settings: BookingSettings; days: DaySlots[] }> {
  const settings = await loadSettings(db);
  if (!settings.enabled) return { settings, days: [] };
  const now = Date.now();
  const [blackouts, busy, calendar] = await Promise.all([
    db.from('booking_blackouts').select('starts_on, ends_on').gte('ends_on', localDate(now, settings.timezone)),
    // A request waiting on an answer (093) holds its time too.
    db.from('bookings').select('starts_at, ends_at').in('status', ['confirmed', 'pending']).gte('ends_at', new Date(now).toISOString()),
    // Busy on the Outlook calendar (migrations 043/044; [] without them).
    calendarBusy(db, new Date(now - 86_400_000).toISOString(), new Date(now + (settings.max_days_ahead + 2) * 86_400_000).toISOString()),
  ]);
  return {
    settings,
    days: openSlots(settings, (blackouts.data ?? []) as Blackout[], [...(busy.data ?? []), ...calendarBlocks(calendar, settings.timezone)], now),
  };
}

/** True when the slot clashes with something on the Outlook calendar right now (read live). */
async function clashesWithCalendarNow(db: SupabaseClient, settings: BookingSettings, startsAt: string, endsAt: string): Promise<boolean> {
  if (!outlookConfigured()) return false;
  const conn = await loadConnection(db).catch(() => null);
  const buffer = settings.buffer_minutes * 60_000;
  const start = Date.parse(startsAt) - buffer;
  const end = Date.parse(endsAt) + buffer;
  // A day either side, so all-day events are caught.
  const events = await liveBusy(db, conn, new Date(start - 86_400_000).toISOString(), new Date(end + 86_400_000).toISOString());
  if (!events) return false; // can't read it live; the slot list already used the mirror
  return calendarBlocks(events, settings.timezone).some((b) => start < Date.parse(b.ends_at) && end > Date.parse(b.starts_at));
}

function validZone(tz: string | undefined) {
  if (!tz) return null;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
    return tz;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------- invites

function icsDate(iso: string) {
  return iso.replace(/[-:]/g, '').replace(/\.\d{3}/, '');
}

function icsText(s: string) {
  return s.replace(/\\/g, '\\\\').replace(/\n/g, '\\n').replace(/[,;]/g, (c) => `\\${c}`);
}

/** A calendar file both sides can add. METHOD:CANCEL removes it again. */
function ics(b: { id: string; starts_at: string; ends_at: string }, summary: string, description: string, location: string | null, cancel = false) {
  return [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Thrive Creative Studios//Booking//EN',
    `METHOD:${cancel ? 'CANCEL' : 'PUBLISH'}`,
    'BEGIN:VEVENT',
    `UID:${b.id}@thrivecreativestudios.org`,
    `DTSTAMP:${icsDate(new Date().toISOString())}`,
    `DTSTART:${icsDate(b.starts_at)}`,
    `DTEND:${icsDate(b.ends_at)}`,
    `SUMMARY:${icsText(summary)}`,
    `DESCRIPTION:${icsText(description)}`,
    ...(location ? [`LOCATION:${icsText(location)}`] : []),
    `STATUS:${cancel ? 'CANCELLED' : 'CONFIRMED'}`,
    `SEQUENCE:${cancel ? 1 : 0}`,
    ...(cancel ? [] : ['BEGIN:VALARM', 'TRIGGER:-PT30M', 'ACTION:DISPLAY', 'DESCRIPTION:Call in 30 minutes', 'END:VALARM']),
    'END:VEVENT',
    'END:VCALENDAR',
  ].join('\r\n');
}

function emailHtml(
  heading: string,
  lines: string[],
  button?: { href: string; label: string },
  opts: { details?: { label: string; value: string }[]; toClient?: boolean } = {},
) {
  return brandEmail({
    title: heading,
    preheader: lines[0],
    heading,
    body: [
      ...lines.slice(0, 1).map((l) => paragraph(l)),
      opts.details?.length ? rows(opts.details) : '',
      ...lines.slice(1).map((l) => paragraph(l)),
      button ? emailButton(button.href, button.label) : '',
      opts.toClient ? signoff() : '',
    ].join('\n'),
  });
}

async function sendEmail(to: string, subject: string, html: string, text: string, invite?: string) {
  const apiKey = process.env.RESEND_API_KEY;
  const from = process.env.CONTACT_NOTIFY_FROM;
  if (!apiKey || !from) return;
  try {
    const { error } = await new Resend(apiKey).emails.send({
      from,
      to,
      subject,
      html,
      text,
      ...(invite ? { attachments: [{ filename: 'invite.ics', content: Buffer.from(invite).toString('base64') }] } : {}),
    });
    if (error) console.error('Booking email failed:', error.message);
  } catch (e) {
    console.error('Booking email failed:', e);
  }
}

// ---------------------------------------------------------------- booking

export async function createBooking(
  db: SupabaseClient,
  input: z.infer<typeof bookSchema>,
  site: string,
  host: string | null,
) {
  const { settings, days } = await availability(db);
  if (!settings.enabled) throw new BookingError('Booking is closed right now — please use the contact form.');

  const startsAt = new Date(input.starts_at).toISOString();
  if (!days.some((d) => d.slots.includes(startsAt))) {
    throw new BookingError('That time is no longer available. Please pick another.');
  }
  const endsAt = new Date(Date.parse(startsAt) + settings.duration_minutes * 60_000).toISOString();
  if (await clashesWithCalendarNow(db, settings, startsAt, endsAt)) {
    throw new BookingError('That time was just taken. Please pick another.');
  }
  const visitorTz = validZone(input.visitor_tz) ?? settings.timezone;
  const service = input.service_slug ? SERVICE_SEO[input.service_slug] : null;
  const token = randomBytes(24).toString('base64url');

  const { data: booking, error } = await db
    .from('bookings')
    .insert({
      token,
      starts_at: startsAt,
      ends_at: endsAt,
      name: input.name,
      email: input.email,
      company: input.company,
      phone: input.phone,
      service_slug: input.service_slug ?? null,
      notes: input.notes,
      visitor_tz: visitorTz,
    })
    .select('*')
    .single();
  if (error) {
    if (error.code === '23505') throw new BookingError('Someone just booked that time. Please pick another.');
    throw new BookingError(error.message);
  }

  const studioTime = describeTime(startsAt, settings.timezone);
  const visitorTime = describeTime(startsAt, visitorTz);

  // The CRM side: an inquiry (which the triggers turn into a contact and
  // deal), and a follow-up task on the day of the call.
  const attribution = await attributionFor(db, input.attribution as AttributionInput | undefined, host);
  const basic = {
    name: input.name,
    email: input.email,
    project_type: service?.name ?? null,
    message: [`Booked a ${settings.title.toLowerCase()} for ${studioTime}.`, input.notes].filter(Boolean).join('\n\n'),
    status: 'new',
    page_url: `${site}/book`,
  };
  const columns = 'id, crm_contact_id, crm_deal_id';
  let { data: inq } = await db
    .from('contact_inquiries')
    .insert({ ...basic, company: input.company, ...(attribution ?? {}) })
    .select(columns)
    .single();
  if (!inq) {
    // A newer inquiry column may be missing (migrations 020/024); the
    // booking still stands and still reaches the CRM.
    ({ data: inq } = await db.from('contact_inquiries').insert(basic).select(columns).single());
  }

  let taskId: string | null = null;
  if (inq?.crm_contact_id) {
    const { data: task } = await db
      .from('crm_tasks')
      .insert({ contact_id: inq.crm_contact_id, title: `Intro call — ${studioTime.split(' at ')[1]}`, due_date: localDate(Date.parse(startsAt), settings.timezone) })
      .select('id')
      .single();
    taskId = task?.id ?? null;
  }
  await db.from('bookings').update({
    inquiry_id: inq?.id ?? null,
    crm_contact_id: inq?.crm_contact_id ?? null,
    crm_deal_id: inq?.crm_deal_id ?? null,
    crm_task_id: taskId,
  }).eq('id', booking.id);

  await advanceLead(db, inq?.crm_deal_id, 'call');

  // On the Outlook calendar chosen in Settings → Booking (hello@'s), so it's there with everything else.
  await addBookingToCalendar(db, { ...booking, crm_contact_id: inq?.crm_contact_id ?? null }, settings);

  // Emails with the invite, and a text to Lauren.
  const where = settings.meeting_link ?? settings.meeting_note;
  const manage = `${site}/book/${token}`;
  const summary = `${settings.title} — Thrive Creative Studios`;
  await Promise.all([
    sendEmail(
      input.email,
      `Booked: ${settings.title} on ${visitorTime}`,
      emailHtml(
        `You're booked, ${input.name.split(' ')[0]}!`,
        [
          `${settings.title} with Lauren at Thrive Creative Studios.`,
          'The calendar invite is attached. If something comes up, you can cancel or pick a new time below.',
        ],
        { href: manage, label: 'Cancel or rebook' },
        { details: [{ label: 'When', value: visitorTime }, { label: 'Where', value: where }], toClient: true },
      ),
      `You're booked: ${settings.title}\nWhen: ${visitorTime}\nWhere: ${where}\n\nCancel or rebook: ${manage}`,
      ics(booking, summary, `${settings.title} with Lauren at Thrive Creative Studios.\n${where}\n\nCancel or rebook: ${manage}`, settings.meeting_link),
    ),
    process.env.CONTACT_NOTIFY_TO
      ? sendEmail(
          process.env.CONTACT_NOTIFY_TO,
          `New call booked: ${input.name} — ${studioTime}`,
          emailHtml('New call booked', [
            `${input.name}${input.company ? `, ${input.company}` : ''} — ${input.email}${input.phone ? ` · ${input.phone}` : ''}`,
            `When: ${studioTime}`,
            service ? `About: ${service.name}` : '',
            input.notes ? `Notes: ${input.notes}` : '',
          ].filter(Boolean), inq?.crm_contact_id ? { href: `${site}/admin?contact=${inq.crm_contact_id}`, label: 'Open in CRM' } : undefined),
          `New call booked: ${input.name} (${input.email}) — ${studioTime}${input.notes ? `\n\n${input.notes}` : ''}`,
          ics(booking, `Call: ${input.name}${input.company ? ` (${input.company})` : ''}`, `${input.email}${input.phone ? ` · ${input.phone}` : ''}\n${input.notes ?? ''}`, settings.meeting_link),
        )
      : Promise.resolve(),
    textAgency(`New call booked: ${input.name} — ${studioTime}`),
  ]);

  return { id: booking.id as string, starts_at: startsAt, token, visitorTime, where };
}

export async function cancelBooking(
  db: SupabaseClient,
  by: { token: string } | { id: string },
  cancelledBy: 'visitor' | 'admin',
  site: string,
) {
  const query = db.from('bookings').select('*').in('status', ['confirmed', 'pending']);
  const { data: booking } = await ('token' in by ? query.eq('token', by.token) : query.eq('id', by.id)).maybeSingle();
  if (!booking) throw new BookingError('That booking was not found or is already cancelled.');

  await db.from('bookings').update({ status: 'cancelled', cancelled_at: new Date().toISOString(), cancelled_by: cancelledBy }).eq('id', booking.id);
  await removeBookingFromCalendar(db, booking);
  if (booking.crm_task_id) await db.from('crm_tasks').delete().eq('id', booking.crm_task_id).is('completed_at', null);
  if (booking.crm_contact_id) {
    await db.from('crm_activities').insert({
      contact_id: booking.crm_contact_id,
      deal_id: booking.crm_deal_id,
      kind: 'note',
      body: `${booking.status === 'pending' ? 'Call request for' : 'Call on'} ${describeTime(booking.starts_at, 'America/Chicago')} was ${booking.status === 'pending' && cancelledBy === 'admin' ? 'withdrawn' : 'cancelled'} by ${cancelledBy === 'visitor' ? 'them' : 'you'}.`,
    });
  }

  const settings = await loadSettings(db);
  // Calls between Lauren and a client (093) carry their own topic.
  const callTitle = booking.requested_by && booking.requested_by !== 'visitor' ? firstLine(booking.notes) : settings.title;
  const request = booking.status === 'pending';
  const visitorTime = describeTime(booking.starts_at, booking.visitor_tz ?? settings.timezone);
  const studioTime = describeTime(booking.starts_at, settings.timezone);
  // A Teams meeting's cancellation comes from Outlook; otherwise cancel the site's .ics.
  const cancelInvite = booking.teams_join_url || booking.status === 'pending' ? undefined : ics(booking, `${settings.title} — Thrive Creative Studios`, 'Cancelled', null, true);

  await Promise.all([
    booking.email
      ? sendEmail(
          booking.email,
          request ? `Call request withdrawn: ${visitorTime}` : `Cancelled: ${callTitle} on ${visitorTime}`,
          emailHtml(request ? 'That call request is off' : 'Your call is cancelled', [
            request
              ? `The call request for ${visitorTime} (${callTitle}) is ${cancelledBy === 'admin' ? 'withdrawn, so there’s nothing to answer. I’ll be in touch about another time.' : 'cancelled.'}`
              : `${callTitle} on ${visitorTime} is cancelled${cancelledBy === 'admin' ? ' — sorry for the change. Please pick another time that works for you.' : '.'}`,
          ], { href: `${site}/book`, label: 'Book another time' }, { toClient: true }),
          `${request ? 'The call request for' : 'Your'} ${callTitle} on ${visitorTime} is cancelled. Book another time: ${site}/book`,
          cancelInvite,
        )
      : Promise.resolve(),
    cancelledBy === 'visitor' && process.env.CONTACT_NOTIFY_TO
      ? sendEmail(process.env.CONTACT_NOTIFY_TO, `${request ? 'Call request cancelled' : 'Call cancelled'}: ${booking.name} — ${studioTime}`, emailHtml(request ? 'Call request cancelled' : 'Call cancelled', [`${booking.name} cancelled ${request ? 'the call request for' : 'their call on'} ${studioTime}.`]), `${booking.name} cancelled ${request ? 'the call request for' : 'their call on'} ${studioTime}.`, cancelInvite)
      : Promise.resolve(),
    cancelledBy === 'visitor' ? textAgency(`${request ? 'Call request' : 'Call'} cancelled: ${booking.name} — ${studioTime}`) : Promise.resolve(),
  ]);
}

// ---------------------------------------------------------------- calls between Lauren and a client (093)
//
// A call Lauren books for someone, or a client books from their portal, is a
// request (status 'pending', requested_by 'admin' | 'client') until the
// other side answers:
//   approve → confirmed: a Teams meeting on Lauren's Outlook calendar with
//             them invited (Outlook sends the Teams invite), a task on the
//             day, the lead moved to Call, both told;
//   decline → that one is 'declined' and the decliner suggests another time
//             (Lauren any time, a client one of the open booking times),
//             which is a new request the other side answers.
// The client answers on /book/<token> (any contact) or in their portal.

export const adminBookSchema = z.object({
  contact_id: z.string().uuid(),
  starts_at: z.string().datetime(),
  duration_minutes: z.number().int().min(10).max(240),
  title: z.string().trim().min(2).max(80),
  notes: z.string().trim().max(2000).optional().transform((v) => v || null),
  deal_id: z.string().uuid().nullish(),
  /** The number to call, for a phone call; without one it's a Teams meeting (100). */
  call_phone: z.string().trim().max(40).nullish().transform((v, ctx) => {
    if (!v) return null;
    const phone = normalizePhone(v);
    if (!phone) ctx.addIssue({ code: 'custom', message: 'Check the phone number.' });
    return phone;
  }),
  /** Email them the request (and the confirmation once they accept). */
  notify: z.boolean(),
  /** Book even though it overlaps another booking or something on Outlook. */
  force: z.boolean().optional(),
});

export const respondSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('approve') }),
  z.object({ action: z.literal('decline'), new_starts_at: z.string().datetime(), note: z.string().trim().max(1000).optional() }),
]);

type Side = 'admin' | 'client';
type By = { kind: 'admin' } | { kind: 'portal'; clientId: string | null; project: string | null };

const firstLine = (notes: string | null | undefined) => (notes ?? '').split('\n')[0] || 'Call with Lauren';
const restOf = (notes: string | null | undefined) => (notes ?? '').split('\n').slice(2).join('\n').trim() || null;
const PENDING_COLUMNS = { status: 'pending' } as const;

async function portalClientOf(db: SupabaseClient, contactId: string | null) {
  if (!contactId) return null;
  const { data } = await db.from('crm_contacts').select('portal_client_id').eq('id', contactId).maybeSingle();
  return (data?.portal_client_id as string | null) ?? null;
}

function portalActivity(db: SupabaseClient, clientId: string | null, text: string) {
  if (!clientId) return Promise.resolve();
  return db.from('portal_activity').insert({ client_id: clientId, text, dot_color: '#3943b7' }).then(() => undefined, () => undefined);
}

/**
 * Ask for a call: Lauren for someone in the CRM (by.kind 'admin'), or a client
 * from their portal / the booking link (by.kind 'portal', an open slot only).
 * `counterOf` is the request this one answers ("that time doesn't work, how
 * about…"). Before 093 it books straight away, as it used to.
 */
export async function bookForContact(
  db: SupabaseClient,
  input: z.infer<typeof adminBookSchema>,
  site: string,
  by: By = { kind: 'admin' },
  counter: { of: string; note: string | null } | null = null,
) {
  const settings = await loadSettings(db);
  const side: Side = by.kind === 'portal' ? 'client' : 'admin';
  if (side === 'client') {
    const { days } = await availability(db);
    if (!settings.enabled) throw new BookingError('Booking calls is switched off right now. Send me a message instead.');
    if (!days.some((d) => d.slots.includes(new Date(input.starts_at).toISOString()))) throw new BookingError('That time was just taken. Please pick another.');
  }
  const { data: contact } = await db.from('crm_contacts').select('id, name, email, phone, company').eq('id', input.contact_id).maybeSingle();
  if (!contact) throw new BookingError('That person was not found.');
  if (side === 'admin' && input.notify && !contact.email) throw new BookingError('They have no email address for the request. Add one, or turn off “Email them”.');
  // They have to see the request somewhere to answer it: their email or their portal.
  if (side === 'admin' && !input.notify && !(await portalClientOf(db, contact.id))) throw new BookingError('They have no portal to see the request in, so turn on “Email them”.');

  const startsAt = new Date(input.starts_at).toISOString();
  if (Date.parse(startsAt) < Date.now() - 5 * 60_000) throw new BookingError('That time has passed. To record a call that happened, use Log call.');
  const endsAt = new Date(Date.parse(startsAt) + input.duration_minutes * 60_000).toISOString();

  if (!input.force) {
    const { data: overlap } = await db.from('bookings').select('name, starts_at').in('status', ['confirmed', 'pending'])
      .lt('starts_at', endsAt).gt('ends_at', startsAt).limit(1);
    if (overlap?.length) throw new BookingError(`CLASH:It overlaps the call with ${overlap[0].name} at ${describeTime(overlap[0].starts_at, settings.timezone).split(' at ')[1]}.`);
    if (await clashesWithCalendarNow(db, { ...settings, buffer_minutes: 0 }, startsAt, endsAt)) throw new BookingError('CLASH:Something on your Outlook calendar is at that time.');
  }

  let dealId = input.deal_id ?? null;
  if (!dealId) {
    const { data: deal } = await db.from('crm_deals').select('id').eq('contact_id', contact.id).is('closed_at', null)
      .not('stage', 'in', '(won,lost)').order('updated_at', { ascending: false }).limit(1).maybeSingle();
    dealId = deal?.id ?? null;
  }

  const name = contact.name || contact.company || contact.email || 'Client';
  const phone = input.call_phone ? formatPhone(input.call_phone) : null;
  const base = {
    token: randomBytes(24).toString('base64url'), starts_at: startsAt, ends_at: endsAt,
    name, email: contact.email ?? '', company: contact.company, phone: contact.phone,
    notes: [input.title, input.notes].filter(Boolean).join('\n\n'),
    visitor_tz: settings.timezone, crm_contact_id: contact.id, crm_deal_id: dealId,
  };
  let { data: booking, error } = await db.from('bookings')
    .insert({ ...base, ...PENDING_COLUMNS, requested_by: side, ...(input.call_phone ? { call_phone: input.call_phone } : {}), ...(counter ? { counter_of: counter.of } : {}) }).select('*').single();
  // Before 100 a phone call would quietly turn into a Teams one.
  if (error && input.call_phone && error.message.includes('call_phone')) throw new BookingError('Phone calls need migration 100. Run it in Supabase, or pick Teams.');
  let legacy = false;
  if (error && (error.code === '23514' || error.code === '42703' || error.code === 'PGRST204')) {
    // Before 093: no requests yet, so book it straight away as before.
    ({ data: booking, error } = await db.from('bookings').insert(base).select('*').single());
    legacy = true;
  }
  if (error || !booking) {
    if (error?.code === '23505') throw new BookingError('CLASH:Another call already starts at exactly that time.');
    throw new BookingError(error?.message ?? 'Could not book the call');
  }

  const clientId = by.kind === 'portal' ? by.clientId ?? await portalClientOf(db, contact.id) : await portalClientOf(db, contact.id);
  const studioTime = describeTime(startsAt, settings.timezone);

  if (legacy) {
    await confirmBooking(db, booking, site, side === 'admin' ? 'client' : 'admin', { notify: input.notify, legacy: true });
    return { id: booking.id as string, starts_at: startsAt, studioTime, pending: false };
  }

  await db.from('crm_activities').insert({
    contact_id: contact.id, deal_id: dealId, kind: 'note',
    body: side === 'client'
      ? `${counter ? 'Suggested another time' : 'Asked for a call'} from their portal: ${studioTime} (${input.duration_minutes} min), ${input.title}.${input.notes ? `\n\n${input.notes}` : ''}${counter?.note ? `\n\n${counter.note}` : ''}`
      : `${counter ? 'Suggested another time' : `Asked them for a ${phone ? 'phone call' : 'call'}`}: ${studioTime} (${input.duration_minutes} min), ${input.title}.${phone ? ` You’ll call ${phone}.` : ''} Waiting on them to accept.`,
  });

  const manage = `${site}/book/${booking.token}`;
  if (side === 'admin') {
    await portalActivity(db, clientId, `Lauren ${counter ? 'suggested a new time' : 'asked for a call'}: ${input.title}, ${studioTime}`);
    if (input.notify && contact.email) {
      const first = (contact.name || '').split(' ')[0];
      await sendEmail(
        contact.email,
        `${counter ? 'A new time' : 'Can we talk'}? ${input.title} on ${studioTime}`,
        emailHtml(
          counter ? `How about this time${first ? `, ${first}` : ''}?` : `Can we talk${first ? `, ${first}` : ''}?`,
          [
            counter ? 'That time didn’t work for me, so here’s another one.' : `I’d like to set up a call: ${input.title}.`,
            ...(counter?.note ? [counter.note] : []),
            ...(input.notes ? [input.notes] : []),
            phone
              ? `It’s a phone call: I’ll call you at ${phone}. Accept it, or suggest a time that works better for you.`
              : 'Accept it and you’ll get the Teams invite, or suggest a time that works better for you.',
          ],
          { href: manage, label: 'Accept or suggest a time' },
          { details: [{ label: 'When', value: `${studioTime} (Central)` }, { label: 'How long', value: `${input.duration_minutes} minutes` }, ...(phone ? [{ label: 'Where', value: `By phone, I’ll call ${phone}` }] : [])], toClient: true },
        ),
        `${input.title} on ${studioTime} (Central), ${input.duration_minutes} minutes.${phone ? ` It's a phone call: I'll call you at ${phone}.` : ''}\n\nAccept or suggest another time: ${manage}`,
      );
    }
  } else {
    await portalActivity(db, clientId, `You ${counter ? 'suggested a new time' : 'asked for a call'}: ${input.title}, ${studioTime}. Waiting for Lauren to confirm.`);
    const link = `${site}/admin/crm/calls`;
    await Promise.all([
      process.env.CONTACT_NOTIFY_TO
        ? sendEmail(
            process.env.CONTACT_NOTIFY_TO,
            `${counter ? 'New time suggested' : 'Call request'}: ${name} — ${studioTime}`,
            emailHtml(counter ? `${name} suggested another time` : `${name} asked for a call`, [
              `${name}${contact.company && contact.company !== name ? `, ${contact.company}` : ''} ${counter ? 'can’t make your time and suggested' : 'asked for'} ${studioTime} (${input.duration_minutes} min).`,
              `About: ${input.title}`,
              counter?.note ? `Their note: ${counter.note}` : '',
              input.notes ? `Their note: ${input.notes}` : '',
              phone
                ? `It’s a phone call: you’ll call ${phone}. Approve it (it goes on your calendar) or suggest another time.`
                : 'Approve it (it goes on your calendar with a Teams invite to them) or suggest another time.',
            ].filter(Boolean), { href: link, label: 'Approve or suggest a time' }),
            `${name} ${counter ? 'suggested' : 'asked for'} a call: ${studioTime}, ${input.title}${input.notes ? `\n\n${input.notes}` : ''}\n\nApprove or suggest another time: ${link}`,
          )
        : Promise.resolve(),
      textAgency(`${name} ${counter ? 'suggested a new call time' : 'asked for a call'}: ${input.title}, ${studioTime}. Approve: ${link}`),
      contact.email
        ? sendEmail(
            contact.email,
            `Call requested: ${studioTime}`,
            emailHtml('Got it, I’ll confirm soon', [
              `You asked for ${input.title} on ${studioTime} (Central). I’ll confirm it, or suggest another time${phone ? `. It’s a phone call: I’ll call you at ${phone}.` : ', and you’ll get the Teams invite once it’s set.'}`,
            ], { href: manage, label: 'See or cancel the request' }, { toClient: true }),
            `You asked for ${input.title} on ${studioTime} (Central). I'll confirm soon. See or cancel: ${manage}`,
          )
        : Promise.resolve(),
    ]);
  }
  return { id: booking.id as string, starts_at: startsAt, studioTime, pending: true };
}

type BookingRecord = Record<string, unknown> & {
  id: string; token: string; starts_at: string; ends_at: string; name: string; email: string; company: string | null; phone: string | null;
  notes: string | null; crm_contact_id: string | null; crm_deal_id: string | null; status: string; requested_by?: string;
  service_slug: string | null; teams_join_url?: string | null; call_phone?: string | null;
};

/** Approved: a Teams meeting on Lauren's calendar with them invited (or a plain event with their number, for a phone call), a task, and both told. */
async function confirmBooking(db: SupabaseClient, booking: BookingRecord, site: string, approvedBy: Side, opts: { notify?: boolean; legacy?: boolean } = {}) {
  const settings = await loadSettings(db);
  const title = firstLine(booking.notes);
  const studioTime = describeTime(booking.starts_at, settings.timezone);
  const minutes = Math.round((Date.parse(booking.ends_at) - Date.parse(booking.starts_at)) / 60_000);
  if (!opts.legacy) {
    const { data: done } = await db.from('bookings').update({ status: 'confirmed', responded_at: new Date().toISOString() })
      .eq('id', booking.id).eq('status', 'pending').select('id');
    if (!done?.length) throw new BookingError('That request was already answered.');
  }

  if (booking.crm_contact_id) {
    const { data: task } = await db.from('crm_tasks')
      .insert({ contact_id: booking.crm_contact_id, title: `${title}: ${studioTime.split(' at ')[1]}`, due_date: localDate(Date.parse(booking.starts_at), settings.timezone) })
      .select('id').single();
    await db.from('bookings').update({ crm_task_id: task?.id ?? null }).eq('id', booking.id);
    if (!opts.legacy) {
      await db.from('crm_activities').insert({
        contact_id: booking.crm_contact_id, deal_id: booking.crm_deal_id, kind: 'note',
        body: `Call confirmed${approvedBy === 'client' ? ' by them' : ''}: ${studioTime} (${minutes} min), ${title}.`,
      });
    }
  }
  await advanceLead(db, booking.crm_deal_id, 'call');

  // Teams meeting with them invited, when they have an email. A phone call has no link of any kind.
  const phone = booking.call_phone ? formatPhone(booking.call_phone) : null;
  const cal = await addBookingToCalendar(db, booking, settings, phone ? { phone, title } : { teams: true, title });
  const join = phone ? null : cal.joinUrl ?? settings.meeting_link;
  const where = phone ? `By phone, I’ll call you at ${phone}` : cal.joinUrl ? 'Microsoft Teams (the invite is in your email)' : settings.meeting_link ?? settings.meeting_note;
  const manage = `${site}/book/${booking.token}`;
  const clientId = await portalClientOf(db, booking.crm_contact_id);
  await portalActivity(db, clientId, `Call confirmed: ${title}, ${studioTime}`);

  const first = (booking.name || '').split(' ')[0];
  await Promise.all([
    booking.email && opts.notify !== false
      ? sendEmail(
          booking.email,
          `Confirmed: ${title} on ${studioTime}`,
          emailHtml(first ? `You’re booked, ${first}!` : 'You’re booked!', [
            `${title} with Lauren at Thrive Creative Studios.`,
            phone ? `It’s a phone call: I’ll call you at ${phone}. The calendar invite is attached.` : cal.invited ? 'The Microsoft Teams invite is on its way from my calendar. Accept it to add the call to yours.' : 'The calendar invite is attached.',
            'If something comes up, you can cancel or ask for a new time below.',
          ], join ? { href: join, label: cal.joinUrl ? 'Join on Teams' : 'Meeting link' } : { href: manage, label: 'Cancel or rebook' },
          { details: [{ label: 'When', value: `${studioTime} (Central)` }, { label: 'Where', value: where }, { label: 'Change it', value: manage }], toClient: true }),
          `Confirmed: ${title}\nWhen: ${studioTime} (Central)\nWhere: ${where}${join ? `\nJoin: ${join}` : ''}\n\nCancel or rebook: ${manage}`,
          // Outlook sends the Teams invite; otherwise attach the site's own.
          cal.invited ? undefined : ics(booking, `${title} — Thrive Creative Studios`, `${title} with Lauren at Thrive Creative Studios.\n${where}\n\nCancel or rebook: ${manage}`, phone ? `Phone: ${phone}` : join ?? null),
        )
      : Promise.resolve(),
    approvedBy === 'client'
      ? Promise.all([
          process.env.CONTACT_NOTIFY_TO
            ? sendEmail(process.env.CONTACT_NOTIFY_TO, `Call accepted: ${booking.name} — ${studioTime}`,
                emailHtml('They accepted the call', [`${booking.name} accepted ${title} on ${studioTime}.`, phone ? `It’s a phone call: call them at ${phone}. It’s on your calendar.` : cal.joinUrl ? 'It’s on your Outlook calendar as a Teams meeting with them invited.' : 'It’s on your calendar.'],
                  booking.crm_contact_id ? { href: `${site}/admin?contact=${booking.crm_contact_id}`, label: 'Open them' } : undefined),
                `${booking.name} accepted ${title} on ${studioTime}.${phone ? ` Call them at ${phone}.` : ''}`)
            : Promise.resolve(),
          textAgency(`${booking.name} accepted the call: ${title}, ${studioTime}${phone ? `. Call ${phone}` : ''}`),
        ])
      : Promise.resolve(),
  ]);
  return { joinUrl: cal.joinUrl };
}

/**
 * Answer a request. `who` is the side answering: Lauren ('admin') answers the
 * client's, the client ('client', via the link or the portal) answers
 * Lauren's. Declining suggests another time, which becomes the new request.
 */
export async function respondToBooking(
  db: SupabaseClient,
  ref: { id: string } | { token: string },
  answer: z.infer<typeof respondSchema>,
  who: Side,
  site: string,
  /** The portal client answering, so it's only their own. */
  portalContactId?: string,
) {
  const q = db.from('bookings').select('*');
  const { data: booking } = await ('id' in ref ? q.eq('id', ref.id) : q.eq('token', ref.token)).maybeSingle();
  if (!booking || (portalContactId && booking.crm_contact_id !== portalContactId)) throw new BookingError('That call request was not found.');
  if (booking.status !== 'pending') throw new BookingError(booking.status === 'confirmed' ? 'That call is already confirmed.' : 'That request was already answered.');
  if (booking.requested_by === who) throw new BookingError(who === 'admin' ? 'You asked for this one; it’s waiting on them.' : 'This one is waiting for Lauren to confirm.');
  if (Date.parse(booking.starts_at) < Date.now()) throw new BookingError('That time has passed. Suggest another one instead.');

  if (answer.action === 'approve') return confirmBooking(db, booking as BookingRecord, site, who);

  // Declined: free the time, then ask for the new one.
  const { data: done } = await db.from('bookings').update({ status: 'declined', responded_at: new Date().toISOString(), decline_note: answer.note || null })
    .eq('id', booking.id).eq('status', 'pending').select('id');
  if (!done?.length) throw new BookingError('That request was already answered.');
  const minutes = Math.round((Date.parse(booking.ends_at) - Date.parse(booking.starts_at)) / 60_000);
  try {
    return await bookForContact(db, {
      contact_id: booking.crm_contact_id,
      starts_at: answer.new_starts_at,
      duration_minutes: minutes,
      title: firstLine(booking.notes),
      notes: restOf(booking.notes),
      deal_id: booking.crm_deal_id,
      call_phone: booking.call_phone ?? null,
      notify: true,
    }, site, who === 'admin' ? { kind: 'admin' } : { kind: 'portal', clientId: null, project: null }, { of: booking.id, note: answer.note || null });
  } catch (e) {
    // The new time didn't work: put the request back as it was.
    await db.from('bookings').update({ status: 'pending', responded_at: null, decline_note: null }).eq('id', booking.id);
    throw e;
  }
}
