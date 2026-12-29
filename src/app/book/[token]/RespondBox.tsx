'use client';

// On /book/<token> when Lauren asked for the call: Accept (the Teams invite,
// or a calendar invite for a phone call, follows by email) or Suggest another time (one of her open booking times,
// with a note). POST /api/booking/<token>/respond.
// `move`: a booked call, moved to another open time straight away
// (GET / POST /api/booking/<token>/move).

import { useEffect, useState } from 'react';
import s from '../book.module.css';

type Day = { date: string; slots: string[] };
const dayParts = (iso: string) => {
  const d = new Date(iso);
  return { weekday: d.toLocaleDateString('en-US', { weekday: 'short' }), day: d.getDate(), month: d.toLocaleDateString('en-US', { month: 'short' }) };
};
const timeLabel = (iso: string) => new Date(iso).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
const fullLabel = (iso: string) => new Date(iso).toLocaleString('en-US', { weekday: 'long', month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit' });

export default function RespondBox({ token, phone, move = false }: { token: string; move?: boolean; /** Set when it's a phone call. */ phone: string | null }) {
  const [state, setState] = useState<'idle' | 'suggest' | 'accepted' | 'suggested'>('idle');
  const [busy, setBusy] = useState(false);
  const [days, setDays] = useState<Day[] | null>(null);
  const [date, setDate] = useState<string | null>(null);
  const [slot, setSlot] = useState<string | null>(null);
  const [note, setNote] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    if (state !== 'suggest' || days) return;
    fetch(move ? `/api/booking/${token}/move` : '/api/booking', { cache: 'no-store' }).then((r) => r.json())
      .then((j) => setDays(j?.data?.enabled ? (j.data.days as Day[]).filter((d) => d.slots.length).slice(0, 14) : []))
      .catch(() => setDays([]));
  }, [state, days, token, move]);

  async function send(body: Record<string, unknown>, next: 'accepted' | 'suggested') {
    setBusy(true); setError('');
    const res = await fetch(`/api/booking/${token}/${move ? 'move' : 'respond'}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).catch(() => null);
    setBusy(false);
    if (res?.ok) { setState(next); return; }
    const j = await res?.json().catch(() => ({}));
    setError(j?.error ?? 'Something went wrong. Please try again.');
    // The times may have changed: load them again.
    setSlot(null); setDays(null);
  }

  if (state === 'accepted') return <p className={s.lede} role="status"><strong>You’re booked.</strong> {phone ? `Lauren will call you at ${phone}. The calendar invite is on its way to your email.` : 'The Microsoft Teams invite is on its way to your email.'}</p>;
  if (state === 'suggested' && move) return <p className={s.lede} role="status"><strong>Moved{slot ? ` to ${fullLabel(slot)}` : ''}.</strong> Lauren knows, and the updated invite is on its way to your email. <a href={`/book/${token}`}>See your call</a></p>;
  if (state === 'suggested') return <p className={s.lede} role="status"><strong>Sent.</strong> Lauren will confirm {slot ? fullLabel(slot) : 'your time'} or suggest another, and you’ll get an email either way.</p>;

  const day = days?.find((d) => d.date === date) ?? days?.[0] ?? null;
  return (
    <div className={s.form}>
      {error && <p className={s.error} role="alert">{error}</p>}
      {state !== 'suggest' ? (
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10 }}>
          {!move && (
            <button type="button" className={s.submit} disabled={busy} onClick={() => void send({ action: 'approve' }, 'accepted')}>
              {busy ? 'Saving…' : 'Accept'}
            </button>
          )}
          <button type="button" className={s.submit} style={move ? undefined : { background: '#fff', color: '#141414', border: '2px solid #141414' }} onClick={() => setState('suggest')}>
            {move ? 'Change the time' : 'Suggest another time'}
          </button>
        </div>
      ) : (
        <>
          <p className={s.lede}><strong>Pick a time that works better</strong> (shown in your time zone).</p>
          {days === null ? <p className={s.lede}>Loading times…</p> : days.length === 0 ? (
            <p className={s.lede}>No open times right now. Reply to the email and we’ll find one.</p>
          ) : (
            <>
              <div className={s.days} role="group" aria-label="Day">
                {days.map((d) => {
                  const l = dayParts(d.slots[0]);
                  const on = d.date === day?.date;
                  return (
                    <button key={d.date} type="button" aria-pressed={on} className={`${s.day} ${on ? s.dayOn : ''}`} onClick={() => { setDate(d.date); setSlot(null); }}>
                      <span className={s.dayWeek}>{l.weekday}</span><span className={s.dayNum}>{l.day}</span><span className={s.dayMonth}>{l.month}</span>
                    </button>
                  );
                })}
              </div>
              {day && (
                <div className={s.slots} role="group" aria-label="Time">
                  {day.slots.map((iso) => (
                    <button key={iso} type="button" aria-pressed={slot === iso} className={`${s.slot} ${slot === iso ? s.slotOn : ''}`} onClick={() => setSlot(iso)}>{timeLabel(iso)}</button>
                  ))}
                </div>
              )}
            </>
          )}
          <label className={s.field}>
            A note for Lauren (optional)
            <textarea value={note} maxLength={1000} rows={3} onChange={(e) => setNote(e.target.value)} />
          </label>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10 }}>
            <button type="button" className={s.submit} disabled={!slot || busy}
              onClick={() => slot && void send(move ? { starts_at: slot, note } : { action: 'decline', new_starts_at: slot, note }, 'suggested')}>
              {busy ? (move ? 'Moving…' : 'Sending…') : slot ? `${move ? 'Move it to' : 'Suggest'} ${fullLabel(slot)}` : 'Pick a time'}
            </button>
            <button type="button" className={s.submit} style={{ background: '#fff', color: '#141414', border: '2px solid #141414' }} onClick={() => setState('idle')}>Back</button>
          </div>
        </>
      )}
    </div>
  );
}
