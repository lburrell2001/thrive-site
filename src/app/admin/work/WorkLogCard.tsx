'use client';

// A project's work log (migration 089): what was done each day and how long
// it took. Shared entries show on the client's My Projects with the hours;
// "Email the update" sends the ones they haven't been emailed yet.

import { useState } from 'react';
import p from '../proposals/proposals.module.css';
import w from '../crm/workspace.module.css';
import k from './work.module.css';
import { formatDate } from '../proposals/adminApi';
import type { ProjectTask } from '@/lib/projectWork';
import { byDay, dallasToday, dayLabel, hoursInput, hoursText, parseHours, totalMinutes, type WorkLogEntry } from '@/lib/workLog';

type Act = (body: Record<string, unknown>, done?: string) => Promise<boolean>;

const QUICK = ['0.5', '1', '1.5', '2', '3', '4'];

function weekStart(): string {
  const d = new Date(`${dallasToday()}T12:00:00`);
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
  return d.toISOString().slice(0, 10);
}

export default function WorkLogCard({ log, tasks, ready, busy, clientEmail, act }: {
  log: WorkLogEntry[]; tasks: ProjectTask[]; ready: boolean; busy: boolean; clientEmail: string | null; act: Act;
}) {
  const [day, setDay] = useState(dallasToday);
  const [hours, setHours] = useState('');
  const [text, setText] = useState('');
  const [taskId, setTaskId] = useState('');
  const [finished, setFinished] = useState(false);
  const [shared, setShared] = useState(true);
  const [note, setNote] = useState('');
  const [editing, setEditing] = useState<string | null>(null);

  const minutes = parseHours(hours);
  const canAdd = !!day && !!minutes && !!text.trim() && day <= dallasToday();
  const total = totalMinutes(log);
  const week = totalMinutes(log.filter((e) => e.worked_on >= weekStart()));
  const unsent = log.filter((e) => e.shared && !e.sent_at);
  const unsentMinutes = totalMinutes(unsent);
  const days = byDay(log);
  const taskTitle = (id: string | null) => tasks.find((t) => t.id === id)?.title ?? null;
  const openTasks = tasks.filter((t) => !t.done_at || t.id === taskId);

  async function add() {
    if (!canAdd) return;
    const saved = await act({
      action: 'add_log', worked_on: day, minutes, description: text.trim(), task_id: taskId || null, shared, done: !!taskId && finished,
    }, shared ? 'Logged. The client sees it in My Projects.' : 'Logged (just for you).');
    if (saved) { setHours(''); setText(''); setTaskId(''); setFinished(false); }
  }

  async function sendUpdate() {
    if (!window.confirm(`Email ${clientEmail ?? 'the client'} the ${unsent.length} entr${unsent.length === 1 ? 'y' : 'ies'} they haven’t had yet (${hoursText(unsentMinutes)})?`)) return;
    if (await act({ action: 'send_update', note: note.trim() || undefined }, `Update emailed to ${clientEmail ?? 'the client'}.`)) setNote('');
  }

  return (
    <section className={k.card} style={{ marginTop: 16 }}>
      <div className={k.cardHead}>
        <h2 className={k.cardTitle}>Work log</h2>
        {total > 0 && (
          <span className={k.logTotals}>
            <span className={k.pillBlue}>{hoursText(total)} total</span>
            {week > 0 && <span className={k.pillGreen}>{hoursText(week)} this week</span>}
          </span>
        )}
      </div>
      {!ready && <p className={k.prompt}>Run migration 089 in Supabase to start the work log.</p>}
      <p className={w.muted} style={{ margin: '0 0 12px' }}>What you did and how long it took. The client sees each day with its hours under this project in My Projects.</p>

      <form onSubmit={(e) => { e.preventDefault(); void add(); }}>
        <div className={k.logForm}>
          <label>
            <span className={p.label}>Day</span>
            <input type="date" className={p.input} value={day} max={dallasToday()} onChange={(e) => setDay(e.target.value)} />
          </label>
          <label>
            <span className={p.label}>Hours</span>
            <input className={p.input} value={hours} inputMode="decimal" placeholder="1.5 or 1:30" onChange={(e) => setHours(e.target.value)}
              aria-invalid={!!hours && !minutes} />
            <span className={k.chips}>
              {QUICK.map((q) => (
                <button key={q} type="button" className={`${k.chip} ${hours === q ? k.chipOn : ''}`} onClick={() => setHours(q)}>{q}</button>
              ))}
            </span>
            {hours && !minutes && <span className={k.error} style={{ fontSize: 12 }}>Try 1.5, 1:30 or 45m</span>}
          </label>
          <label>
            <span className={p.label}>What you did</span>
            <textarea className={p.textarea} rows={3} value={text} placeholder="Set up the product pages and loaded the first 6 products"
              onChange={(e) => setText(e.target.value)} />
          </label>
        </div>
        <div className={k.logOptions}>
          {openTasks.length > 0 && (
            <select className={p.select} value={taskId} aria-label="Checklist item"
              onChange={(e) => { setTaskId(e.target.value); setFinished(false); if (e.target.value && !text.trim()) setText(taskTitle(e.target.value) ?? ''); }}>
              <option value="">Checklist item (optional)</option>
              {openTasks.map((t) => <option key={t.id} value={t.id}>{t.title}</option>)}
            </select>
          )}
          {taskId && (
            <label className={k.check}>
              <input type="checkbox" checked={finished} onChange={(e) => setFinished(e.target.checked)} />
              This finished it (tick it off)
            </label>
          )}
          <label className={k.check}>
            <input type="checkbox" checked={shared} onChange={(e) => setShared(e.target.checked)} />
            Show the client
          </label>
          <button type="submit" className={`${p.btn} ${p.btnPrimary} ${p.btnSmall}`} disabled={busy || !canAdd || !ready}>Log it</button>
        </div>
      </form>

      {unsent.length > 0 && (
        <div className={k.update}>
          <p><strong>{unsent.length} entr{unsent.length === 1 ? 'y' : 'ies'} ({hoursText(unsentMinutes)})</strong> the client hasn’t been emailed yet. They can already see them in their portal.</p>
          <input className={p.input} value={note} placeholder="A note with the update (optional)" onChange={(e) => setNote(e.target.value)} aria-label="Note with the update" />
          <div>
            <button type="button" className={`${p.btn} ${p.btnSmall}`} disabled={busy || !clientEmail} onClick={sendUpdate}>
              Email the update{clientEmail ? ` to ${clientEmail}` : ''}
            </button>
          </div>
        </div>
      )}

      {days.length === 0 ? (
        ready && <p className={w.muted} style={{ marginTop: 12 }}>Nothing logged yet.</p>
      ) : (
        <div className={k.days}>
          {days.map((d) => (
            <div key={d.day} className={k.day}>
              <div className={k.dayHead}>
                <span>{dayLabel(d.day)}</span>
                <span className={k.pillBlack}>{hoursText(d.minutes)}</span>
              </div>
              <ul className={k.entries}>
                {d.entries.map((e) => editing === e.id ? (
                  <EditEntry key={e.id} entry={e} tasks={tasks} busy={busy}
                    onCancel={() => setEditing(null)}
                    onSave={async (patch) => { if (await act({ action: 'update_log', log_id: e.id, ...patch }, 'Saved.')) setEditing(null); }} />
                ) : (
                  <li key={e.id} className={k.entry}>
                    <span className={k.entryHours}>{hoursText(e.minutes)}</span>
                    <span className={k.entryText}>
                      {e.description}
                      <span className={k.entryMeta}>
                        {taskTitle(e.task_id) && <span>For: {taskTitle(e.task_id)}</span>}
                        {!e.shared ? <span className={k.flagDone}>Only you</span>
                          : e.sent_at ? <span>Emailed {formatDate(e.sent_at)}</span>
                          : <span className={k.flag}>Not emailed yet</span>}
                      </span>
                    </span>
                    <span className={k.entryActions}>
                      <button type="button" className={k.textBtn} onClick={() => setEditing(e.id)}>Edit</button>
                      <button type="button" className={k.iconBtn} aria-label="Delete this entry" disabled={busy}
                        onClick={() => { if (window.confirm(`Delete “${e.description.slice(0, 60)}” (${hoursText(e.minutes)})?`)) void act({ action: 'delete_log', log_id: e.id }, 'Deleted.'); }}>×</button>
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}

function EditEntry({ entry, tasks, busy, onSave, onCancel }: {
  entry: WorkLogEntry; tasks: ProjectTask[]; busy: boolean;
  onSave: (patch: { worked_on: string; minutes: number; description: string; task_id: string | null; shared: boolean }) => void;
  onCancel: () => void;
}) {
  const [day, setDay] = useState(entry.worked_on);
  const [hours, setHours] = useState(hoursInput(entry.minutes));
  const [text, setText] = useState(entry.description);
  const [taskId, setTaskId] = useState(entry.task_id ?? '');
  const [shared, setShared] = useState(entry.shared);
  const minutes = parseHours(hours);
  const ok = !!day && !!minutes && !!text.trim();

  return (
    <li className={k.editEntry}>
      <div className={k.logForm}>
        <label>
          <span className={p.label}>Day</span>
          <input type="date" className={p.input} value={day} max={dallasToday()} onChange={(e) => setDay(e.target.value)} />
        </label>
        <label>
          <span className={p.label}>Hours</span>
          <input className={p.input} value={hours} onChange={(e) => setHours(e.target.value)} aria-invalid={!minutes} />
        </label>
        <label>
          <span className={p.label}>What you did</span>
          <textarea className={p.textarea} rows={2} value={text} onChange={(e) => setText(e.target.value)} />
        </label>
      </div>
      <div className={k.logOptions}>
        {tasks.length > 0 && (
          <select className={p.select} value={taskId} aria-label="Checklist item" onChange={(e) => setTaskId(e.target.value)}>
            <option value="">No checklist item</option>
            {tasks.map((t) => <option key={t.id} value={t.id}>{t.title}</option>)}
          </select>
        )}
        <label className={k.check}>
          <input type="checkbox" checked={shared} onChange={(e) => setShared(e.target.checked)} />
          Show the client
        </label>
        <button type="button" className={`${p.btn} ${p.btnSmall}`} onClick={onCancel}>Cancel</button>
        <button type="button" className={`${p.btn} ${p.btnPrimary} ${p.btnSmall}`} disabled={busy || !ok}
          onClick={() => minutes && onSave({ worked_on: day, minutes, description: text.trim(), task_id: taskId || null, shared })}>Save</button>
      </div>
    </li>
  );
}
