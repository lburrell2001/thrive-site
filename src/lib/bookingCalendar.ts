// Calls booked on /book, added to an Outlook calendar (migration 054): the
// one chosen in Settings → Booking (`booking_settings.calendar_mailbox`) —
// Lauren's own, or hello@'s, which she has Full Access to. The event has the
// guest's details and the meeting link in it, is marked busy with a 15-minute
// reminder, and has no attendees, so Outlook sends nothing (the guest already
// gets the site's email with an invite). Cancelling the booking deletes it.
// Never blocks a booking: a failure is logged and the booking stands.
//
// Calls between Lauren and a client (093) go on when they're approved, as a
// Teams meeting on Lauren's own calendar with them as an attendee, so Outlook
// sends them the Teams invite (and the cancellation if it's called off). A
// phone call (100) goes on the same calendar with the number to call instead.

import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import { graph, hasCalendarWrite, loadConnection, mailboxPath, type Connection } from './outlook';
import type { BookingSettings } from './bookingTime';
import { SERVICE_SEO } from './serviceSeo';
import { SITE_URL } from './seo';

type BookingRow = {
  id: string; starts_at: string; ends_at: string; name: string; email: string;
  company: string | null; phone: string | null; service_slug: string | null; notes: string | null;
  crm_contact_id?: string | null;
};

/** Graph wants a bare date-time with the zone given separately. */
const utc = (iso: string) => new Date(iso).toISOString().slice(0, 19);
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));

/** Whether bookings can go on this mailbox's calendar with the current sign-in. */
export function canWriteCalendar(conn: Connection | null, mailbox: string | null | undefined): boolean {
  if (!conn || !mailbox) return false;
  const own = mailbox.toLowerCase() === conn.account_email.toLowerCase();
  if (!own && !conn.shared_mailboxes.some((m) => m.toLowerCase() === mailbox.toLowerCase())) return false;
  return hasCalendarWrite(conn.granted_scopes, !own);
}

export async function addBookingToCalendar(
  db: SupabaseClient,
  booking: BookingRow,
  settings: BookingSettings,
  /** Teams meeting with them invited (approved client calls); returns its join link. */
  opts: { teams?: boolean; /** A phone call: the number to call, as shown. */ phone?: string; title?: string; /** false: don't have Outlook invite them. */ invite?: boolean } = {},
): Promise<{ joinUrl: string | null; invited: boolean }> {
  const none = { joinUrl: null, invited: false };
  try {
    const conn = await loadConnection(db);
    // A Teams meeting is organised from Lauren's own calendar (a shared
    // mailbox has no Teams); else the calendar chosen in Settings → Booking.
    const mailbox = (opts.teams || opts.phone) && conn && canWriteCalendar(conn, conn.account_email) ? conn.account_email : settings.calendar_mailbox;
    if (!mailbox) return none;
    if (!conn || !canWriteCalendar(conn, mailbox)) {
      console.error('[booking calendar] not added: reconnect Outlook with calendar access, or pick a connected mailbox');
      return none;
    }
    const service = booking.service_slug ? (SERVICE_SEO as Record<string, { name: string } | undefined>)[booking.service_slug]?.name : null;
    const rows: [string, string | null | undefined][] = [
      ['Name', booking.name], ['Email', booking.email], [opts.phone ? 'Call them at' : 'Phone', opts.phone ?? booking.phone], ['Company', booking.company],
      ['Interested in', service], ['Notes', booking.notes], ['Meeting link', opts.phone ? null : settings.meeting_link],
    ];
    const body = [
      `<p><strong>${esc(opts.title ?? settings.title)}</strong>${opts.teams || opts.phone ? '' : ', booked on thrivecreativestudios.org/book'}.</p>`,
      '<table>',
      ...rows.filter(([, v]) => v).map(([k, v]) => `<tr><td style="padding:2px 12px 2px 0;color:#6b6b6b">${k}</td><td>${esc(String(v)).replace(/\n/g, '<br>')}</td></tr>`),
      '</table>',
      booking.crm_contact_id ? `<p><a href="${SITE_URL}/admin?contact=${booking.crm_contact_id}">Open them in the CRM</a></p>` : '',
    ].join('');
    const teams = Boolean(opts.teams && booking.email);
    const event = await graph<{ id: string; onlineMeeting?: { joinUrl?: string } | null }>(db, `${mailboxPath(conn, mailbox)}/events`, {
      method: 'POST',
      body: JSON.stringify({
        subject: `${opts.title ?? settings.title}: ${booking.name}${booking.company ? ` (${booking.company})` : ''}`,
        body: { contentType: 'HTML', content: body },
        start: { dateTime: utc(booking.starts_at), timeZone: 'UTC' },
        end: { dateTime: utc(booking.ends_at), timeZone: 'UTC' },
        location: opts.phone ? { displayName: `Phone: ${opts.phone}` } : !teams && settings.meeting_link ? { displayName: settings.meeting_link } : undefined,
        ...(teams ? {
          isOnlineMeeting: true,
          onlineMeetingProvider: 'teamsForBusiness',
          ...(opts.invite === false ? {} : { attendees: [{ emailAddress: { address: booking.email, name: booking.name }, type: 'required' }] }),
        } : {}),
        showAs: 'busy',
        isReminderOn: true,
        reminderMinutesBeforeStart: 15,
        categories: ['Thrive booking'],
      }),
    });
    const joinUrl = event.onlineMeeting?.joinUrl ?? null;
    await db.from('bookings').update({ outlook_event_id: event.id, outlook_mailbox: mailbox }).eq('id', booking.id);
    if (joinUrl) await db.from('bookings').update({ teams_join_url: joinUrl }).eq('id', booking.id).then(() => undefined, () => undefined);
    return { joinUrl, invited: teams && opts.invite !== false };
  } catch (e) {
    console.error('[booking calendar] add failed', e);
    return none;
  }
}

/**
 * The call has a new time: move its event (Outlook sends anyone invited the
 * update; the Teams link stays the same). True when Outlook has the new time,
 * or when the call was never on a calendar.
 */
export async function moveBookingOnCalendar(db: SupabaseClient, booking: { starts_at: string; ends_at: string; outlook_event_id?: unknown; outlook_mailbox?: unknown }): Promise<boolean> {
  const id = booking.outlook_event_id as string | null | undefined;
  const mailbox = booking.outlook_mailbox as string | null | undefined;
  if (!id || !mailbox) return true;
  try {
    const conn = await loadConnection(db);
    if (!conn) return false;
    await graph(db, `${mailboxPath(conn, mailbox)}/events/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify({ start: { dateTime: utc(booking.starts_at), timeZone: 'UTC' }, end: { dateTime: utc(booking.ends_at), timeZone: 'UTC' } }),
    });
    // The copy the site reads, so the old time frees up now and not at the next sync.
    await db.from('calendar_events').update({ starts_at: booking.starts_at, ends_at: booking.ends_at }).eq('graph_id', id);
    return true;
  } catch (e) {
    console.error('[booking calendar] move failed', e);
    return false;
  }
}

export async function removeBookingFromCalendar(db: SupabaseClient, booking: { outlook_event_id?: string | null; outlook_mailbox?: string | null; teams_join_url?: string | null }): Promise<void> {
  if (!booking.outlook_event_id || !booking.outlook_mailbox) return;
  try {
    const conn = await loadConnection(db);
    if (!conn) return;
    const path = `${mailboxPath(conn, booking.outlook_mailbox)}/events/${encodeURIComponent(booking.outlook_event_id)}`;
    // A Teams meeting with them invited: cancel it, so Outlook tells them.
    if (booking.teams_join_url) {
      try { await graph(db, `${path}/cancel`, { method: 'POST', body: JSON.stringify({ comment: 'This call is cancelled.' }) }); return; }
      catch (e) { console.error('[booking calendar] cancel failed, deleting', e); }
    }
    await graph(db, path, { method: 'DELETE' });
  } catch (e) {
    console.error('[booking calendar] remove failed', e);
  }
}
