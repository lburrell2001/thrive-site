'use client';

// A client asked for a call and the time doesn't work: suggest another (one
// of your open booking times, or any time) with a note. POST
// /api/bookings/<id>/respond { action: 'decline', new_starts_at, note }: their
// time is declined and yours goes to them to accept or answer.

import { useEffect, useState } from 'react';
import p from '../proposals/proposals.module.css';
import s from './crm.module.css';
import { apiSend } from '../proposals/adminApi';
import { dayLabel, soon, timeLabel, type Day } from './BookCallDialog';

export function SuggestTimeDialog({ bookingId, name, onClose, onDone }: {
  bookingId: string;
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

  useEffect(() => {
    let cancelled = false;
    fetch('/api/booking', { cache: 'no-store' }).then((r) => r.json())
      .then((j) => { if (!cancelled) setDays(j?.data?.enabled ? (j.data.days as Day[]).filter((d) => d.slots.length).slice(0, 7) : []); })
      .catch(() => { if (!cancelled) setDays([]); });
    return () => { cancelled = true; };
  }, []);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && !busy) onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose, busy]);

  const pickedDay = days?.find((d) => d.date === day) ?? days?.[0] ?? null;
  const startsAt = other ? (at ? new Date(at).toISOString() : null) : slot;

  async function send() {
    if (!startsAt) return;
    setBusy(true); setError('');
    try {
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
        <h2 id="suggest-title" className={s.modalTitle}>Suggest another time to {name}</h2>
        <div style={{ display: 'grid', gap: 14 }}>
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
            <textarea className={p.textarea} style={{ minHeight: 64 }} value={note} maxLength={1000} onChange={(e) => setNote(e.target.value)} placeholder="I’m on a shoot that morning. Does the afternoon work?" />
          </label>
          {error && <p style={{ color: 'var(--a-danger)', fontSize: 13.5, margin: 0 }}>{error}</p>}
          <div className={s.modalActions} style={{ marginTop: 0 }}>
            <button type="button" className={p.btn} disabled={busy} onClick={onClose}>Cancel</button>
            <button type="button" className={`${p.btn} ${p.btnPrimary}`} disabled={busy || !startsAt} onClick={() => void send()}>{busy ? 'Sending…' : 'Suggest this time'}</button>
          </div>
        </div>
      </div>
    </>
  );
}
