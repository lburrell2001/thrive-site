'use client';

// Book A Call: the client asks for a call (what it's about, which project, a
// day and one of Lauren's open times, a note); Lauren approves it (they get
// the Teams invite) or suggests another time. Calls Lauren asks for show
// here with Accept / Suggest Another Time. Server: /api/portal/bookings
// (GET, POST to ask) and /api/portal/bookings/[id] (answer).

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
  upcoming: { id: string; starts_at: string; ends_at: string; title: string; note: string | null; state: 'confirmed' | 'theirs' | 'waiting'; join_url: string | null; call_phone: string | null; manage: string }[];
};

/** A day, then one of its open times. */
function SlotPicker({ days, slot, onPick }: { days: Data['days']; slot: string | null; onPick: (iso: string | null) => void }) {
  const [day, setDay] = useState<string | null>(null);
  const shown = days.slice(0, 10);
  const pickedDay = shown.find((d) => d.date === day) ?? shown[0] ?? null;
  if (shown.length === 0) return <p className={s.muted}>No open times in the next few weeks. Send me a message from Brain Dump and I’ll find one with you.</p>;
  return (
    <>
      <div className={s.choices} role="group" aria-label="Day">
        {shown.map((d) => (
          <button key={d.date} type="button" className={`${s.choice} ${pickedDay?.date === d.date ? s.choiceOn : ''}`}
            onClick={() => { setDay(d.date); onPick(null); }} aria-pressed={pickedDay?.date === d.date}>{dayLabel(d.slots[0])}</button>
        ))}
      </div>
      {pickedDay && (
        <div className={s.choices} role="group" aria-label="Time" style={{ marginTop: 10 }}>
          {pickedDay.slots.map((iso) => (
            <button key={iso} type="button" className={`${s.choice} ${slot === iso ? s.choiceOn : ''}`} onClick={() => onPick(iso)} aria-pressed={slot === iso}>{timeLabel(iso)}</button>
          ))}
        </div>
      )}
    </>
  );
}

/** A call Lauren asked for: accept it, or suggest another time. */
function Request({ call, days, onDone }: { call: Data['upcoming'][number]; days: Data['days']; onDone: (msg: string) => Promise<void> }) {
  const [suggesting, setSuggesting] = useState(false);
  const [slot, setSlot] = useState<string | null>(null);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function answer(body: Record<string, unknown>, msg: string) {
    setBusy(true); setError('');
    try {
      await portalApi(`/api/portal/bookings/${call.id}`, { method: 'POST', body });
      portalTrack('action', { label: body.action === 'approve' ? 'Accepted a call' : 'Suggested another call time' });
      await onDone(msg);
    } catch (e) { setError(e instanceof Error ? e.message : 'Could not answer'); setBusy(false); }
  }
  return (
    <section className={s.card} style={{ display: 'grid', gap: 12, borderColor: '#9409ce', borderWidth: 2 }}>
      <div>
        <h2 className={s.h2}>Lauren Asked For A Call</h2>
        <p style={{ margin: '6px 0 0', fontSize: 16 }}><strong>{fullLabel(call.starts_at)}</strong> · {call.title}</p>
        {call.call_phone && <p style={{ margin: '6px 0 0', fontSize: 15 }}>By phone: I’ll call you at {call.call_phone}.</p>}
        {call.note && <p className={s.muted} style={{ marginTop: 6, fontSize: 14, whiteSpace: 'pre-wrap' }}>{call.note}</p>}
      </div>
      {error && <p className={s.err}>{error}</p>}
      {!suggesting ? (
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10 }}>
          <button type="button" className={`${s.btn} ${s.btnPrimary}`} disabled={busy} onClick={() => void answer({ action: 'approve' }, `You’re booked for ${fullLabel(call.starts_at)}. ${call.call_phone ? `I’ll call you at ${call.call_phone}.` : 'The Teams invite is on its way to your email.'}`)}>
            {busy ? 'Saving…' : 'Accept'}
          </button>
          <button type="button" className={s.btn} disabled={busy} onClick={() => setSuggesting(true)}>Suggest Another Time</button>
        </div>
      ) : (
        <div style={{ display: 'grid', gap: 12 }}>
          <p style={{ margin: 0, fontWeight: 700, fontSize: 15 }}>Pick A Time That Works Better</p>
          <SlotPicker days={days} slot={slot} onPick={setSlot} />
          <textarea className={`${s.input} ${s.textarea}`} style={{ minHeight: 70 }} value={note} maxLength={1000} onChange={(e) => setNote(e.target.value)} placeholder="A note for Lauren (optional)" />
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10 }}>
            <button type="button" className={`${s.btn} ${s.btnPrimary}`} disabled={!slot || busy}
              onClick={() => slot && void answer({ action: 'decline', new_starts_at: slot, note }, `Sent. Lauren will confirm ${fullLabel(slot)} or suggest another time.`)}>
              {busy ? 'Sending…' : slot ? `Suggest ${dayLabel(slot)} At ${timeLabel(slot)}` : 'Pick A Time'}
            </button>
            <button type="button" className={s.btn} disabled={busy} onClick={() => setSuggesting(false)}>Back</button>
          </div>
        </div>
      )}
    </section>
  );
}

const dayLabel = (iso: string) => new Date(iso).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
const timeLabel = (iso: string) => new Date(iso).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
const fullLabel = (iso: string) => new Date(iso).toLocaleString('en-US', { weekday: 'long', month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit' });

export default function CallsPage() {
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState('');
  const [topic, setTopic] = useState('');
  const [project, setProject] = useState<string | null>(null);
  const [slot, setSlot] = useState<string | null>(null);
  const [notes, setNotes] = useState('');
  const [busy, setBusy] = useState(false);
  const [booked, setBooked] = useState<string | null>(null);
  const theirs = data?.upcoming.filter((c) => c.state === 'theirs') ?? [];
  const listed = data?.upcoming.filter((c) => c.state !== 'theirs') ?? [];
  const answered = async (msg: string) => { setBooked(msg); await load().catch(() => undefined); };

  const load = () => portalApi<Data>('/api/portal/bookings').then((d) => { setData(d); setError(''); });
  useEffect(() => {
    portalApi<Data>('/api/portal/bookings')
      .then((d) => { setData(d); setTopic(d.topics[0] ?? ''); setProject(d.projects.length === 1 ? d.projects[0] : null); })
      .catch((e) => setError(e instanceof Error ? e.message : 'Could not load the calendar'));
  }, []);


  async function book() {
    if (!slot) return;
    setBusy(true); setError('');
    try {
      await portalApi('/api/portal/bookings', { method: 'POST', body: { starts_at: slot, topic, project, notes } });
      portalTrack('action', { label: `Booked a call: ${topic}` });
      setBooked(`Request sent for ${fullLabel(slot)}. I’ll confirm it (or suggest another time) and you’ll get a Microsoft Teams invite by email.`);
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

      {booked && <div className={s.lockNote} role="status"><strong>{booked}</strong></div>}

      {data && theirs.map((c) => <Request key={c.id} call={c} days={data.days} onDone={answered} />)}

      {listed.length > 0 && (
        <section className={s.card}>
          <h2 className={s.h2}>Coming Up</h2>
          <ul className={s.files}>
            {listed.map((b) => (
              <li key={b.id} className={s.file}>
                <span>
                  <strong>{fullLabel(b.starts_at)}</strong><br />
                  <span className={s.muted}>{b.title}{b.call_phone ? ` · Phone call, I’ll call ${b.call_phone}` : ''}{b.state === 'waiting' ? ' · Waiting for Lauren to confirm' : ''}</span>
                </span>
                <span style={{ display: 'flex', gap: 14, flexWrap: 'wrap', justifyContent: 'flex-end' }}>
                  {b.join_url && <a href={b.join_url} target="_blank" rel="noreferrer" style={{ fontSize: 14, whiteSpace: 'nowrap' }}>Join On Teams</a>}
                  <a href={b.manage} style={{ fontSize: 14, whiteSpace: 'nowrap' }}>{b.state === 'waiting' ? 'Cancel Request' : 'Cancel or Move It'}</a>
                </span>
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
            <h2 className={s.h2}>Ask For A Call</h2>
            <p className={s.muted}>{data.duration_minutes} minutes, on Microsoft Teams. Pick a time that works for you (shown in your time zone); I’ll confirm it or suggest another, and you’ll get the Teams invite.</p>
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
            <div style={{ marginTop: 8 }}><SlotPicker days={data.days} slot={slot} onPick={setSlot} /></div>
          </div>

          <label>
            <p style={{ margin: 0, fontWeight: 700, fontSize: 15 }}>Anything I Should Know First? (Optional)</p>
            <textarea className={`${s.input} ${s.textarea}`} style={{ marginTop: 8 }} value={notes} maxLength={2000} onChange={(e) => setNotes(e.target.value)} placeholder="What you’d like to go over, so I can come ready." />
          </label>

          <div>
            <button type="button" className={`${s.btn} ${s.btnPrimary}`} disabled={!slot || !topic || busy} onClick={() => void book()}>
              {busy ? 'Sending…' : slot ? `Ask For ${dayLabel(slot)} At ${timeLabel(slot)}` : 'Pick A Time'}
            </button>
          </div>
        </section>
      )}
    </div>
  );
}
