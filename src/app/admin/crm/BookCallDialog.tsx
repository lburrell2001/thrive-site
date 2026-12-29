'use client';

// Ask someone already in the CRM (a client, lead, prospect or contact) for a
// call: it's a request (093) they accept or answer with another time; once
// accepted it's a Teams meeting on your Outlook calendar with them invited, or a
// phone call (100) with the number to call. Pick them (or open it from their panel), a topic, a time (one of
// your open booking slots, or any time), how long, and whether to email them
// the invite. POST /api/bookings/book → bookForContact(): it's on your Outlook
// calendar, the Calls page, their timeline and a task on the day; their email
// has the calendar invite and a cancel-or-rebook link.

import { useEffect, useMemo, useState } from 'react';
import p from '../proposals/proposals.module.css';
import s from './crm.module.css';
import { useCrm } from './CrmContext';
import { lifecycleOf } from './shared';
import { adminHeaders } from '@/lib/adminSession';
import { formatPhone, normalizePhone } from '@/lib/phone';

export type Day = { date: string; slots: string[] };

const TOPICS = ['Intro call', 'Discovery call', 'Project check-in', 'Strategy call', 'Review call'];
const LENGTHS = [15, 30, 45, 60];

export const dayLabel = (iso: string) => new Date(iso).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
export const timeLabel = (iso: string) => new Date(iso).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
/** A datetime-local value for an hour from now, on the hour. */
export function soon() {
  const d = new Date(Date.now() + 60 * 60_000);
  d.setMinutes(0, 0, 0);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:00`;
}

export function BookCallDialog({ contactId: given, onClose, onBooked }: {
  /** Opened from someone's panel; otherwise pick them first. */
  contactId?: string;
  onClose: () => void;
  onBooked: (message: string) => void;
}) {
  const { contacts } = useCrm();
  const [contactId, setContactId] = useState(given ?? '');
  const [filter, setFilter] = useState('');
  const person = contacts?.find((c) => c.id === contactId) ?? null;

  const [title, setTitle] = useState('');
  const topic = title || (person && lifecycleOf(person) === 'client' ? 'Project check-in' : 'Intro call');
  const [minutes, setMinutes] = useState<number | null>(null);
  const [days, setDays] = useState<Day[] | null>(null);
  const [slot, setSlot] = useState<string | null>(null);
  const [other, setOther] = useState(false);
  const [at, setAt] = useState(soon);
  const [byPhone, setByPhone] = useState(false);
  const [typedPhone, setPhone] = useState<string | null>(null);
  const phone = typedPhone ?? formatPhone(person?.phone);
  const phoneOk = !byPhone || Boolean(normalizePhone(phone));
  const [notes, setNotes] = useState('');
  const [notifyState, setNotify] = useState<boolean | null>(null);
  const notify = notifyState ?? Boolean(person?.email);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  // The time (and length) that clashed: "Book anyway" only while it's still the one picked.
  const [clashOn, setClashOn] = useState<string | null>(null);

  // Your open slots (Settings → Booking), and the usual length.
  useEffect(() => {
    let cancelled = false;
    fetch('/api/booking', { cache: 'no-store' }).then((r) => r.json()).then((j) => {
      if (cancelled) return;
      const d = j?.data;
      setDays(d?.enabled ? (d.days as Day[]).filter((x) => x.slots.length) : []);
      setMinutes((m) => m ?? (d?.duration_minutes || 30));
    }).catch(() => { if (!cancelled) { setDays([]); setMinutes((m) => m ?? 30); } });
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && !busy) onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose, busy]);

  const q = filter.trim().toLowerCase();
  const found = useMemo(() => (contacts ?? [])
    .filter((c) => !q || [c.name, c.company, c.email, c.phone].some((v) => v?.toLowerCase().includes(q)))
    .slice(0, 50), [contacts, q]);

  const showDays = (days ?? []).slice(0, 7);
  const [dayPick, setDay] = useState<string | null>(null);
  const pickedDay = showDays.find((d) => d.date === dayPick) ?? showDays[0] ?? null;
  const startsAt = other ? (at ? new Date(at).toISOString() : null) : slot;

  async function book(force = false) {
    if (!person || !startsAt) return;
    setBusy(true); setError(''); setClashOn(null);
    try {
      const res = await fetch('/api/bookings/book', {
        method: 'POST',
        headers: { ...(await adminHeaders()), 'Content-Type': 'application/json' },
        body: JSON.stringify({ contact_id: person.id, starts_at: startsAt, duration_minutes: minutes ?? 30, title: topic, notes, call_phone: byPhone ? phone : null, notify, force }),
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) { setError(j.error ?? 'Could not book the call'); setClashOn(j.clash ? `${startsAt}|${minutes}` : null); setBusy(false); return; }
      onBooked(j.data.pending
        ? `Asked ${person.name || person.email} for ${j.data.studioTime}.${notify ? ' They’ll get an email to accept or suggest another time.' : ''} Once they accept it goes on your calendar ${byPhone ? `as a phone call to ${phone}` : 'with a Teams invite'}.`
        : `Booked: ${topic} with ${person.name || person.email}, ${j.data.studioTime}${notify ? '. Invite emailed.' : '.'}`);
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not book the call');
      setBusy(false);
    }
  }

  return (
    <>
      <div className={s.backdrop} onClick={() => { if (!busy) onClose(); }} style={{ zIndex: 60 }} />
      <div className={s.modal} style={{ zIndex: 61, width: 'min(600px, calc(100vw - 32px))' }} role="dialog" aria-modal="true" aria-labelledby="book-call-title">
        <h2 id="book-call-title" className={s.modalTitle}>Book a call{person ? ` with ${person.name || person.email}` : ''}</h2>

        {!person ? (
          <div className={s.formGrid}>
            <label className={s.full}>
              <span className={s.miniLabel}>Who with? A client, lead, prospect or anyone in People</span>
              <input className={p.input} type="search" value={filter} onChange={(e) => setFilter(e.target.value)} placeholder="Name, company, email or phone" autoFocus />
            </label>
            <label className={s.full}>
              <span className={s.miniLabel}>Person</span>
              <select className={p.select} value="" onChange={(e) => setContactId(e.target.value)} size={Math.min(8, Math.max(2, found.length))}>
                {found.map((c) => (
                  <option key={c.id} value={c.id}>{[c.name || c.email, c.company, c.phone && formatPhone(c.phone)].filter(Boolean).join(' · ')}</option>
                ))}
              </select>
            </label>
            <div className={`${s.modalActions} ${s.full}`}>
              <button type="button" className={p.btn} onClick={onClose}>Cancel</button>
            </div>
          </div>
        ) : (
          <div style={{ display: 'grid', gap: 16 }}>
            <div>
              <span className={s.miniLabel}>What’s it about?</span>
              <div className={s.kindPicker} style={{ margin: '0 0 8px' }}>
                {TOPICS.map((t) => (
                  <button key={t} type="button" className={`${p.filterChip} ${topic === t ? p.filterChipOn : ''}`} onClick={() => setTitle(t)}>{t}</button>
                ))}
              </div>
              <input className={p.input} value={topic} maxLength={80} onChange={(e) => setTitle(e.target.value)} aria-label="Call title" />
            </div>

            <div>
              <span className={s.miniLabel}>When?</span>
              {days === null ? <p className={s.eventMeta}>Loading your open times…</p> : (
                <div style={{ display: 'grid', gap: 8 }}>
                  {showDays.length > 0 && (
                    <div className={s.kindPicker} style={{ margin: 0 }} role="group" aria-label="Day">
                      {showDays.map((d) => (
                        <button key={d.date} type="button" className={`${p.filterChip} ${!other && pickedDay?.date === d.date ? p.filterChipOn : ''}`}
                          onClick={() => { setDay(d.date); setOther(false); setSlot(null); }}>{dayLabel(d.slots[0])}</button>
                      ))}
                    </div>
                  )}
                  {!other && pickedDay && (
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }} role="group" aria-label="Time">
                      {pickedDay.slots.map((iso) => (
                        <button key={iso} type="button" className={`${p.btn} ${p.btnSmall} ${slot === iso ? p.btnPrimary : ''}`}
                          onClick={() => setSlot(iso)}>{timeLabel(iso)}</button>
                      ))}
                    </div>
                  )}
                  {showDays.length === 0 && <p className={s.eventMeta} style={{ margin: 0 }}>No open booking times right now (Settings → Booking). Pick any time below.</p>}
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
                    <button type="button" className={`${p.btn} ${p.btnSmall} ${other ? p.btnPrimary : ''}`} onClick={() => setOther(true)}>Another time</button>
                    {other && <input className={p.input} style={{ width: 'auto' }} type="datetime-local" value={at} onChange={(e) => setAt(e.target.value)} aria-label="Date and time" />}
                  </div>
                </div>
              )}
            </div>

            <div>
              <span className={s.miniLabel}>How long?</span>
              <div className={s.kindPicker} style={{ margin: 0 }}>
                {LENGTHS.map((m) => (
                  <button key={m} type="button" className={`${p.filterChip} ${minutes === m ? p.filterChipOn : ''}`} onClick={() => setMinutes(m)}>{m} min</button>
                ))}
              </div>
            </div>

            <div>
              <span className={s.miniLabel}>Where?</span>
              <div className={s.kindPicker} style={{ margin: 0 }} role="group" aria-label="Where">
                {([[false, 'Teams'], [true, 'Phone']] as const).map(([v, label]) => (
                  <button key={label} type="button" className={`${p.filterChip} ${byPhone === v ? p.filterChipOn : ''}`} aria-pressed={byPhone === v} onClick={() => setByPhone(v)}>{label}</button>
                ))}
              </div>
              {byPhone && (
                <label style={{ display: 'block', marginTop: 10 }}>
                  <span className={s.miniLabel}>Number you’ll call (just for this call)</span>
                  <input className={p.input} type="tel" value={phone} maxLength={40} onChange={(e) => setPhone(e.target.value)} placeholder="(806) 555-0100" aria-invalid={!phoneOk} />
                  {!phoneOk && <span className={s.eventMeta} style={{ display: 'block', marginTop: 4 }}>{phone.trim() ? 'That doesn’t look like a full phone number.' : 'No number saved for them. Add one to ask for a phone call.'}</span>}
                </label>
              )}
            </div>

            <label>
              <span className={s.miniLabel}>Agenda or note (optional, it’s in their email)</span>
              <textarea className={p.textarea} style={{ minHeight: 70 }} value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={2000}
                placeholder="We’ll go over the homepage drafts and next steps." />
            </label>

            <label style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: 14 }}>
              <input type="checkbox" checked={notify} disabled={!person.email} onChange={(e) => setNotify(e.target.checked)} />
              {person.email ? `Email them to accept or suggest another time (${person.email})` : 'No email saved, so they can’t be asked by email. Add one under Details.'}
            </label>

            {error && <p style={{ color: 'var(--a-danger)', fontSize: 13.5, margin: 0 }}>{error}</p>}
            <div className={s.modalActions} style={{ marginTop: 0 }}>
              {!given && <button type="button" className={p.btn} disabled={busy} onClick={() => { setContactId(''); setPhone(null); }}>← Someone else</button>}
              <button type="button" className={p.btn} disabled={busy} onClick={onClose}>Cancel</button>
              {clashOn === `${startsAt}|${minutes}`
                ? <button type="button" className={`${p.btn} ${p.btnPrimary}`} disabled={busy || !phoneOk} onClick={() => void book(true)}>Book anyway</button>
                : <button type="button" className={`${p.btn} ${p.btnPrimary}`} disabled={busy || !startsAt || !topic.trim() || !phoneOk} onClick={() => void book()}>{busy ? 'Sending…' : 'Ask them for this time'}</button>}
            </div>
          </div>
        )}
      </div>
    </>
  );
}
