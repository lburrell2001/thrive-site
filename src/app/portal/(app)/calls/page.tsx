'use client';

// Book A Call: the client picks what it's about (and which project), a day
// and one of Lauren's open times, adds a note, and books. They get the
// calendar invite by email; Lauren is emailed and texted. Calls coming up are
// listed with their cancel-or-rebook link. Server: /api/portal/bookings.

import { useEffect, useState } from 'react';
import { portalApi } from '@/lib/portalApi';
import { portalTrack } from '@/lib/portalTrack';
import s from '@/components/questionnaire/questionnaire.module.css';

type Data = {
  enabled: boolean;
  duration_minutes: number;
  meeting_note: string;
  topics: string[];
  days: { date: string; slots: string[] }[];
  projects: string[];
  upcoming: { id: string; starts_at: string; ends_at: string; title: string; manage: string }[];
};

const dayLabel = (iso: string) => new Date(iso).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
const timeLabel = (iso: string) => new Date(iso).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
const fullLabel = (iso: string) => new Date(iso).toLocaleString('en-US', { weekday: 'long', month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit' });

export default function CallsPage() {
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState('');
  const [topic, setTopic] = useState('');
  const [project, setProject] = useState<string | null>(null);
  const [day, setDay] = useState<string | null>(null);
  const [slot, setSlot] = useState<string | null>(null);
  const [notes, setNotes] = useState('');
  const [busy, setBusy] = useState(false);
  const [booked, setBooked] = useState<string | null>(null);

  const load = () => portalApi<Data>('/api/portal/bookings').then((d) => { setData(d); setError(''); });
  useEffect(() => {
    portalApi<Data>('/api/portal/bookings')
      .then((d) => { setData(d); setTopic(d.topics[0] ?? ''); setProject(d.projects.length === 1 ? d.projects[0] : null); })
      .catch((e) => setError(e instanceof Error ? e.message : 'Could not load the calendar'));
  }, []);

  const days = data?.days.slice(0, 10) ?? [];
  const pickedDay = days.find((d) => d.date === day) ?? days[0] ?? null;

  async function book() {
    if (!slot) return;
    setBusy(true); setError('');
    try {
      await portalApi('/api/portal/bookings', { method: 'POST', body: { starts_at: slot, topic, project, notes } });
      portalTrack('action', { label: `Booked a call: ${topic}` });
      setBooked(slot);
      setSlot(null); setNotes('');
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not book the call');
      await load().catch(() => undefined);
      setSlot(null);
    }
    setBusy(false);
  }

  return (
    <div className={s.wrap} style={{ background: '#ffffff', display: 'grid', gap: 16 }}>
      {error && <p className={s.err}>{error}</p>}
      {data === null && !error && <p className={s.muted}>Loading…</p>}

      {booked && (
        <div className={s.lockNote}>
          <strong>You’re booked for {fullLabel(booked)}.</strong> The calendar invite is in your email. {data?.meeting_note}
        </div>
      )}

      {data && data.upcoming.length > 0 && (
        <section className={s.card}>
          <h2 className={s.h2}>Coming Up</h2>
          <ul className={s.files}>
            {data.upcoming.map((b) => (
              <li key={b.id} className={s.file}>
                <span><strong>{fullLabel(b.starts_at)}</strong><br /><span className={s.muted}>{b.title}</span></span>
                <a href={b.manage} style={{ fontSize: 14, whiteSpace: 'nowrap' }}>Cancel or Move It</a>
              </li>
            ))}
          </ul>
        </section>
      )}

      {data && !data.enabled && (
        <section className={`${s.card} ${s.thanks}`}>
          <h2 className={s.h2}>Booking Is Closed Right Now</h2>
          <p className={s.muted} style={{ fontSize: 15, maxWidth: 440, margin: '8px auto 0' }}>
            Send me a message from Brain Dump and I’ll find a time with you.
          </p>
        </section>
      )}

      {data && data.enabled && (
        <section className={s.card} style={{ display: 'grid', gap: 18 }}>
          <div>
            <h2 className={s.h2}>Book A Call With Me</h2>
            <p className={s.muted}>{data.duration_minutes} minutes. Pick a time that works for you; times are shown in your time zone.</p>
          </div>

          <div>
            <p style={{ margin: 0, fontWeight: 700, fontSize: 15 }}>What’s It About?</p>
            <div className={s.choices}>
              {data.topics.map((t) => (
                <button key={t} type="button" className={`${s.choice} ${topic === t ? s.choiceOn : ''}`} onClick={() => setTopic(t)} aria-pressed={topic === t}>{t}</button>
              ))}
            </div>
          </div>

          {data.projects.length > 0 && (
            <div>
              <p style={{ margin: 0, fontWeight: 700, fontSize: 15 }}>Which Project?</p>
              <div className={s.choices}>
                {data.projects.map((pr) => (
                  <button key={pr} type="button" className={`${s.choice} ${project === pr ? s.choiceOn : ''}`} onClick={() => setProject(project === pr ? null : pr)} aria-pressed={project === pr}>{pr}</button>
                ))}
                <button type="button" className={`${s.choice} ${project === null ? s.choiceOn : ''}`} onClick={() => setProject(null)} aria-pressed={project === null}>Not about a project</button>
              </div>
            </div>
          )}

          <div>
            <p style={{ margin: 0, fontWeight: 700, fontSize: 15 }}>When?</p>
            {days.length === 0 ? <p className={s.muted}>No open times in the next few weeks. Send me a message from Brain Dump and I’ll find one with you.</p> : (
              <>
                <div className={s.choices} role="group" aria-label="Day">
                  {days.map((d) => (
                    <button key={d.date} type="button" className={`${s.choice} ${pickedDay?.date === d.date ? s.choiceOn : ''}`}
                      onClick={() => { setDay(d.date); setSlot(null); }} aria-pressed={pickedDay?.date === d.date}>{dayLabel(d.slots[0])}</button>
                  ))}
                </div>
                {pickedDay && (
                  <div className={s.choices} role="group" aria-label="Time" style={{ marginTop: 10 }}>
                    {pickedDay.slots.map((iso) => (
                      <button key={iso} type="button" className={`${s.choice} ${slot === iso ? s.choiceOn : ''}`} onClick={() => setSlot(iso)} aria-pressed={slot === iso}>{timeLabel(iso)}</button>
                    ))}
                  </div>
                )}
              </>
            )}
          </div>

          <label>
            <p style={{ margin: 0, fontWeight: 700, fontSize: 15 }}>Anything I Should Know First? (Optional)</p>
            <textarea className={`${s.input} ${s.textarea}`} style={{ marginTop: 8 }} value={notes} maxLength={2000} onChange={(e) => setNotes(e.target.value)} placeholder="What you’d like to go over, so I can come ready." />
          </label>

          <div>
            <button type="button" className={`${s.btn} ${s.btnPrimary}`} disabled={!slot || !topic || busy} onClick={() => void book()}>
              {busy ? 'Booking…' : slot ? `Book ${dayLabel(slot)} At ${timeLabel(slot)}` : 'Pick A Time'}
            </button>
          </div>
        </section>
      )}
    </div>
  );
}
