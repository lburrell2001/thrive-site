import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import Shell from '../../_site/Shell';
import { serviceClient } from '@/lib/adminAuth';
import { describeTime } from '@/lib/bookingTime';
import { formatPhone } from '@/lib/phone';
import CancelButton from './CancelButton';
import RespondBox from './RespondBox';
import s from '../book.module.css';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = { title: 'Your booking', robots: { index: false, follow: false } };

type Props = { params: Promise<{ token: string }> };

function hasPassed(iso: string) {
  return Date.parse(iso) < Date.now();
}

export default async function ManageBooking({ params }: Props) {
  const { token } = await params;
  if (!/^[A-Za-z0-9_-]{20,64}$/.test(token)) notFound();

  const db = serviceClient();
  // Requests (093): who asked, the Teams link, and the time suggested instead of a declined one.
  type Row = { id: string; starts_at: string; ends_at: string; status: string; visitor_tz: string | null; name: string; notes: string | null; requested_by?: string; teams_join_url?: string | null; call_phone?: string | null };
  let { data: booking } = await db.from('bookings')
    .select('*')
    .eq('token', token).maybeSingle<Row>();
  if (!booking) ({ data: booking } = await db.from('bookings').select('id, starts_at, ends_at, status, visitor_tz, name, notes').eq('token', token).maybeSingle<Row>());
  if (!booking) notFound();
  const { data: next } = booking.status === 'declined'
    ? await db.from('bookings').select('token, starts_at, status').eq('counter_of', booking.id).maybeSingle()
    : { data: null };
  const title = booking.requested_by && booking.requested_by !== 'visitor' ? (booking.notes ?? '').split('\n')[0] : null;
  const agenda = title ? (booking.notes ?? '').split('\n').slice(2).join('\n').trim() : '';
  const minutes = Math.round((Date.parse(booking.ends_at) - Date.parse(booking.starts_at)) / 60_000);

  const when = describeTime(booking.starts_at, booking.visitor_tz ?? 'America/Chicago');
  // A phone call instead of Teams (100).
  const phone = booking.call_phone ? formatPhone(booking.call_phone) : null;
  const past = hasPassed(booking.starts_at);

  return (
    <Shell>
      <div className={s.page}>
        <div className={s.head}>
          <h1 className={s.title}>{
            booking.status === 'cancelled' ? 'Cancelled'
            : booking.status === 'declined' ? 'A new time was suggested'
            : past ? 'Thanks for talking'
            : booking.status === 'pending' && booking.requested_by === 'admin' ? 'Can we talk?'
            : booking.status === 'pending' ? 'Request sent'
            : 'See you soon'
          }</h1>
        </div>
        <div className={s.panel} style={{ maxWidth: 620 }}>
          <p className={s.lede}><strong>{when}</strong>{title ? <> · {title} · {minutes} minutes</> : null}</p>
          {agenda && <p className={s.lede} style={{ whiteSpace: 'pre-wrap' }}>{agenda}</p>}
          {booking.status === 'cancelled' ? (
            <p className={s.lede}>This call is cancelled. <Link href="/book">Book another time →</Link></p>
          ) : booking.status === 'declined' ? (
            <p className={s.lede}>
              This time didn’t work, so another was suggested{next ? <>: <strong>{describeTime(next.starts_at, booking.visitor_tz ?? 'America/Chicago')}</strong>. <a href={`/book/${next.token}`}>See it →</a></> : '.'}
            </p>
          ) : past ? (
            <p className={s.lede}>{booking.status === 'pending' ? 'This request has passed.' : 'This call has already happened.'}</p>
          ) : booking.status === 'pending' && booking.requested_by === 'admin' ? (
            <>
              <p className={s.lede}>{phone ? `Lauren would like to talk by phone, and will call you at ${phone}. Accept, or suggest a time that works better.` : 'Lauren would like to talk. Accept and you’ll get the Microsoft Teams invite, or suggest a time that works better.'}</p>
              <RespondBox token={token} phone={phone} />
            </>
          ) : booking.status === 'pending' ? (
            <>
              <p className={s.lede}>{phone ? `Lauren will confirm this time or suggest another. It’s a phone call, to ${phone}.` : 'Lauren will confirm this time or suggest another, and you’ll get the Microsoft Teams invite by email once it’s set.'}</p>
              <CancelButton token={token} label="Cancel the request" />
            </>
          ) : (
            <>
              {phone && <p className={s.lede}>It’s a phone call: Lauren will call you at <strong>{phone}</strong>.</p>}
              {booking.teams_join_url && <p className={s.lede}><a href={booking.teams_join_url} target="_blank" rel="noreferrer"><strong>Join on Microsoft Teams →</strong></a></p>}
              <p className={s.lede}>Need a different time? Pick another one and it’s changed right away, or cancel the call.</p>
              <RespondBox token={token} phone={phone} move />
              <CancelButton token={token} />
            </>
          )}
        </div>
      </div>
    </Shell>
  );
}
