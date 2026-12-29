'use client';

// A client asked for a call and the time doesn't work: suggest another (one
// of your open booking times, or any time) with a note. POST
// /api/bookings/<id>/respond { action: 'decline', new_starts_at, note }: their
// time is declined and yours goes to them to accept or answer.
//
// `move`: give a booked call a new time (POST /api/bookings/<id>/move). It
// stays booked; they're told, and can still change it.

import { useEffect, useState } from 'react';
import p from '../proposals/proposals.module.css';
import s from './crm.module.css';
import { apiGet, apiSend } from '../proposals/adminApi';
import { adminHeaders } from '@/lib/adminSession';
import { dayLabel, soon, timeLabel, type Day } from './BookCallDialog';

export function SuggestTimeDialog({ bookingId, name, move, onClose, onDone }: {
  bookingId: string;
  /** The call's time now, when it's being moved. */
  move?: string;
  name: string;
  onClose: () => void;
  onDone: (message: string) => void;
}) {
  const [days, setDays] = useState<Day[] | null>(null);
  const [day, setDay] = useState<string | null>(null);
  const [slot, setSlot] = useState<string | null>(null);
  const [other, setOther] = useState(false);
  const [at, setAt] = useState(soon);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [tell, setTell] = useState(true);
  // The time that clashed: "Move it anyway" only while it's still the one picked.
  const [clashOn, setClashOn] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => (move
      ? apiGet<{ enabled: boolean; days: Day[] }>(`/api/bookings/${bookingId}/move`)
      : (await (await fetch('/api/booking', { cache: 'no-store' })).json())?.data as { enabled: boolean; days: Day[] } | undefined))()
      .then((d) => { if (!cancelled) setDays(d?.enabled ? d.days.filter((x) => x.slots.length).slice(0, 7) : []); })
      .catch(() => { if (!cancelled) setDays([]); });
    return () => { cancelled = true; };
  }, [bookingId, move]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && !busy) onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose, busy]);

  const pickedDay = days?.find((d) => d.date === day) ?? days?.[0] ?? null;
  const startsAt = other ? (at ? new Date(at).toISOString() : null) : slot;

  async function send(force = false) {
    if (!startsAt) return;
    setBusy(true); setError(''); setClashOn(null);
    try {
      if (move) {
        const res = await fetch(`/api/bookings/${bookingId}/move`, {
          method: 'POST', headers: { ...(await adminHeaders()), 'Content-Type': 'application/json' },
          body: JSON.stringify({ starts_at: startsAt, note: note.trim() || undefined, notify: tell, force }),
        });
        const j = await res.json().catch(() => ({}));
        if (!res.ok) { setError(j.error ?? 'Could not move the call'); setClashOn(j.clash ? startsAt : null); setBusy(false); return; }
        onDone(`Moved to ${dayLabel(startsAt)} at ${timeLabel(startsAt)}.${tell ? ` ${name} is being told.` : ''}${j.data.onCalendar ? '' : ' Outlook couldn’t be updated, so change it there by hand.'}`);
        onClose();
        return;
      }
      await apiSend(`/api/bookings/${bookingId}/respond`, 'POST', { action: 'decline', new_starts_at: startsAt, note: note.trim() || undefined });
      onDone(`Suggested ${dayLabel(startsAt)} at ${timeLabel(startsAt)} to ${name}. They’ll get an email to accept or suggest another.`);
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not send');
      setBusy(false);
    }
  }

  return (
    <>
      <div className={s.backdrop} onClick={() => { if (!busy) onClose(); }} style={{ zIndex: 60 }} />
      <div className={s.modal} style={{ zIndex: 61, width: 'min(560px, calc(100vw - 32px))' }} role="dialog" aria-modal="true" aria-labelledby="suggest-title">
        <h2 id="suggest-title" className={s.modalTitle}>{move ? `Change the time with ${name}` : `Suggest another time to ${name}`}</h2>
        <div style={{ display: 'grid', gap: 14 }}>
          {move && <p className={s.eventMeta} style={{ margin: 0 }}>Now {dayLabel(move)} at {timeLabel(move)}</p>}
          {days === null ? <p className={s.eventMeta}>Loading your open times…</p> : (
            <div style={{ display: 'grid', gap: 8 }}>
              {days.length > 0 && (
                <div className={s.kindPicker} style={{ margin: 0 }} role="group" aria-label="Day">
                  {days.map((d) => (
                    <button key={d.date} type="button" className={`${p.filterChip} ${!other && pickedDay?.date === d.date ? p.filterChipOn : ''}`}
                      onClick={() => { setDay(d.date); setOther(false); setSlot(null); }}>{dayLabel(d.slots[0])}</button>
                  ))}
                </div>
              )}
              {!other && pickedDay && (
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }} role="group" aria-label="Time">
                  {pickedDay.slots.map((iso) => (
                    <button key={iso} type="button" className={`${p.btn} ${p.btnSmall} ${slot === iso ? p.btnPrimary : ''}`} onClick={() => setSlot(iso)}>{timeLabel(iso)}</button>
                  ))}
                </div>
              )}
              {days.length === 0 && <p className={s.eventMeta} style={{ margin: 0 }}>No open booking times right now. Pick any time below.</p>}
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
                <button type="button" className={`${p.btn} ${p.btnSmall} ${other ? p.btnPrimary : ''}`} onClick={() => setOther(true)}>Another time</button>
                {other && <input className={p.input} style={{ width: 'auto' }} type="datetime-local" value={at} onChange={(e) => setAt(e.target.value)} aria-label="Date and time" />}
              </div>
            </div>
          )}
          <label>
            <span className={s.miniLabel}>A note to them (optional, it’s in their email)</span>
            <textarea className={p.textarea} style={{ minHeight: 64 }} value={note} maxLength={1000} onChange={(e) => setNote(e.target.value)} placeholder={move ? 'A shoot came up that morning, so I moved us.' : 'I’m on a shoot that morning. Does the afternoon work?'} />
          </label>
          {move && (
            <label style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: 14 }}>
              <input type="checkbox" checked={tell} onChange={(e) => setTell(e.target.checked)} />
              Email them the new time, with a link to change it or cancel
            </label>
          )}
          {error && <p style={{ color: 'var(--a-danger)', fontSize: 13.5, margin: 0 }}>{error}</p>}
          <div className={s.modalActions} style={{ marginTop: 0 }}>
            <button type="button" className={p.btn} disabled={busy} onClick={onClose}>Cancel</button>
            <button type="button" className={`${p.btn} ${p.btnPrimary}`} disabled={busy || !startsAt} onClick={() => void send(clashOn === startsAt)}>{busy ? (move ? 'Moving…' : 'Sending…') : !move ? 'Suggest this time' : clashOn && clashOn === startsAt ? 'Move it anyway' : 'Move the call'}</button>
          </div>
        </div>
      </div>
    </>
  );
}
