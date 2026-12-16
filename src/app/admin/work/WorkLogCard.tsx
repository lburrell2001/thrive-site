'use client';

// A project's work log (migrations 089, 092): what was done each day, how
// long it took, pictures/files and links, and where it moved the progress bar
// (the same bar the client sees and the Client tab edits). Shared entries show
// on the client's My Projects; "Email the update" sends the ones they haven't
// been emailed yet.

import { useRef, useState } from 'react';
import p from '../proposals/proposals.module.css';
import w from '../crm/workspace.module.css';
import k from './work.module.css';
import { apiSend, formatDate } from '../proposals/adminApi';
import type { ProjectTask } from '@/lib/projectWork';
import {
  LOG_FILE_MAX, LOG_FILE_TYPES, byDay, cleanUrl, dallasToday, dayLabel, hoursInput, hoursText, linkLabel, parseHours, totalMinutes,
  type WorkLogAttachment, type WorkLogEntry,
} from '@/lib/workLog';

type Act = (body: Record<string, unknown>, done?: string) => Promise<boolean>;

const QUICK = ['0.5', '1', '1.5', '2', '3', '4'];
const STEPS = [10, 25, 50, 75, 90, 100];

function weekStart(): string {
  const d = new Date(`${dallasToday()}T12:00:00`);
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
  return d.toISOString().slice(0, 10);
}

export default function WorkLogCard({ projectId, log, tasks, ready, busy, clientEmail, progress, act, notify }: {
  projectId: string; log: WorkLogEntry[]; tasks: ProjectTask[]; ready: boolean; busy: boolean; clientEmail: string | null;
  /** The project's progress bar now. */
  progress: number;
  act: Act; notify: (msg: string, kind?: 'error') => void;
}) {
  const [day, setDay] = useState(dallasToday);
  const [hours, setHours] = useState('');
  const [text, setText] = useState('');
  const [taskId, setTaskId] = useState('');
  const [finished, setFinished] = useState(false);
  const [shared, setShared] = useState(true);
  const [files, setFiles] = useState<WorkLogAttachment[]>([]);
  const [moveTo, setMoveTo] = useState<number | null>(null);
  const [note, setNote] = useState('');
  const [editing, setEditing] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);

  const minutes = parseHours(hours);
  const canAdd = !!day && !!minutes && !!text.trim() && day <= dallasToday() && !uploading;
  const total = totalMinutes(log);
  const week = totalMinutes(log.filter((e) => e.worked_on >= weekStart()));
  const unsent = log.filter((e) => e.shared && !e.sent_at);
  const unsentMinutes = totalMinutes(unsent);
  const days = byDay(log);
  const taskTitle = (id: string | null) => tasks.find((t) => t.id === id)?.title ?? null;
  const openTasks = tasks.filter((t) => !t.done_at || t.id === taskId);

  async function upload(list: FileList | null, onto: (a: WorkLogAttachment) => void) {
    if (!list?.length) return;
    setUploading(true);
    for (const file of Array.from(list)) {
      if (!LOG_FILE_TYPES[file.type]) { notify(`${file.name}: pictures (PNG, JPG, WebP, GIF) and PDFs only`, 'error'); continue; }
      if (file.size > LOG_FILE_MAX) { notify(`${file.name} is over 15 MB`, 'error'); continue; }
      try {
        const { signedUrl, path } = await apiSend<{ signedUrl: string; path: string }>(`/api/work/${projectId}`, 'POST', {
          action: 'log_upload_url', name: file.name, mime: file.type, size: file.size,
        });
        const up = await fetch(signedUrl, { method: 'PUT', headers: { 'Content-Type': file.type }, body: file });
        if (!up.ok) throw new Error(`Upload failed (${up.status})`);
        onto({ type: 'file', path, name: file.name, size: file.size, mime: file.type, url: URL.createObjectURL(file) });
      } catch (e) {
        notify(e instanceof Error ? `${file.name}: ${e.message}` : `${file.name} didn’t upload`, 'error');
      }
    }
    setUploading(false);
  }

  async function add() {
    if (!canAdd) return;
    const saved = await act({
      action: 'add_log', worked_on: day, minutes, description: text.trim(), task_id: taskId || null, shared, done: !!taskId && finished,
      attachments: files.map(stripUrl), progress: moveTo,
    }, moveTo === 100 ? 'Logged, and the project is at 100%. Send the completion summary below.' : shared ? 'Logged. The client sees it in My Projects.' : 'Logged (just for you).');
    if (saved) { setHours(''); setText(''); setTaskId(''); setFinished(false); setFiles([]); setMoveTo(null); }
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
      <p className={w.muted} style={{ margin: '0 0 12px' }}>What you did, how long it took, and pictures or links to show it. The client sees each day with its hours under this project in My Projects.</p>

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

        <Attachments list={files} onChange={setFiles} uploading={uploading} onFiles={(l) => upload(l, (a) => setFiles((cur) => [...cur, a]))} />

        <div className={k.progressPick}>
          <span className={p.label}>Move the progress bar to</span>
          <span className={k.chips}>
            <button type="button" className={`${k.chip} ${moveTo === null ? k.chipOn : ''}`} onClick={() => setMoveTo(null)}>Leave at {progress}%</button>
            {STEPS.filter((s) => s > progress).map((s) => (
              <button key={s} type="button" className={`${k.chip} ${moveTo === s ? k.chipOn : ''}`} onClick={() => setMoveTo(s)}>{s === 100 ? 'Done (100%)' : `${s}%`}</button>
            ))}
          </span>
          <input type="range" min={0} max={100} step={5} value={moveTo ?? progress} aria-label="Progress after this"
            onChange={(e) => setMoveTo(Number(e.target.value) === progress ? null : Number(e.target.value))} />
          {moveTo !== null && <strong style={{ fontSize: 13 }}>{moveTo}%</strong>}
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
          <button type="submit" className={`${p.btn} ${p.btnPrimary} ${p.btnSmall}`} disabled={busy || !canAdd || !ready}>{uploading ? 'Uploading…' : 'Log it'}</button>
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
                  <EditEntry key={e.id} entry={e} tasks={tasks} busy={busy} uploading={uploading}
                    onFiles={upload}
                    onCancel={() => setEditing(null)}
                    onSave={async (patch) => { if (await act({ action: 'update_log', log_id: e.id, ...patch }, 'Saved.')) setEditing(null); }} />
                ) : (
                  <li key={e.id} className={k.entry}>
                    <span className={k.entryHours}>{hoursText(e.minutes)}</span>
                    <span className={k.entryText}>
                      {e.description}
                      <AttachmentView list={e.attachments ?? []} />
                      <span className={k.entryMeta}>
                        {typeof e.progress === 'number' && <span className={k.flagPink}>Moved to {e.progress}%</span>}
                        {taskTitle(e.task_id) && <span>For: {taskTitle(e.task_id)}</span>}
                        {!e.shared ? <span className={k.flagDone}>Only you</span>
                          : e.sent_at ? <span>Emailed {formatDate(e.sent_at)}</span>
                          : <span className={k.flag}>Not emailed yet</span>}
                      </span>
                    </span>
                    <span className={k.entryActions}>
                      <button type="button" className={k.textBtn} onClick={() => setEditing(e.id)}>Edit</button>
                      <button type="button" className={k.iconBtn} aria-label="Delete this entry" disabled={busy}
                        onClick={() => { if (window.confirm(`Delete “${e.description.slice(0, 60)}” (${hoursText(e.minutes)})${(e.attachments ?? []).some((a) => a.type === 'file') ? ' and its pictures' : ''}?`)) void act({ action: 'delete_log', log_id: e.id }, 'Deleted.'); }}>×</button>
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

/** What the server stores: no preview link. */
const stripUrl = (a: WorkLogAttachment): WorkLogAttachment => (a.type === 'file' ? { type: 'file', path: a.path, name: a.name, size: a.size, mime: a.mime } : a);

/** Pictures/PDFs (upload) and links (typed), with remove. */
function Attachments({ list, onChange, onFiles, uploading }: {
  list: WorkLogAttachment[]; onChange: (l: WorkLogAttachment[]) => void; onFiles: (l: FileList | null) => void; uploading: boolean;
}) {
  const [url, setUrl] = useState('');
  const [label, setLabel] = useState('');
  const input = useRef<HTMLInputElement>(null);
  const clean = cleanUrl(url);

  function addLink() {
    if (!clean) return;
    onChange([...list, { type: 'link', url: clean, label: label.trim() }]);
    setUrl(''); setLabel('');
  }

  return (
    <div className={k.attach}>
      <span className={p.label}>Pictures, files and links (optional)</span>
      {list.length > 0 && (
        <div className={k.attachList}>
          {list.map((a, i) => (
            <span key={a.type === 'file' ? a.path : `${a.url}-${i}`} className={k.attachItem}>
              {a.type === 'file' && a.mime.startsWith('image/') && a.url
                // eslint-disable-next-line @next/next/no-img-element
                ? <img src={a.url} alt="" />
                : <span className={k.attachIcon}>{a.type === 'link' ? '↗' : 'PDF'}</span>}
              <span className={k.attachName}>{a.type === 'link' ? linkLabel(a) : a.name}</span>
              <button type="button" className={k.iconBtn} aria-label={`Remove ${a.type === 'link' ? linkLabel(a) : a.name}`} onClick={() => onChange(list.filter((_, j) => j !== i))}>×</button>
            </span>
          ))}
        </div>
      )}
      <div className={k.attachRow}>
        <input ref={input} type="file" accept={Object.keys(LOG_FILE_TYPES).join(',')} multiple hidden onChange={(e) => { onFiles(e.target.files); e.target.value = ''; }} />
        <button type="button" className={`${p.btn} ${p.btnSmall}`} disabled={uploading} onClick={() => input.current?.click()}>{uploading ? 'Uploading…' : '+ Pictures or PDF'}</button>
        <input className={p.input} value={url} placeholder="Link, e.g. their staging site" aria-label="Link"
          onChange={(e) => setUrl(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addLink(); } }} />
        <input className={p.input} value={label} placeholder="Label (optional)" aria-label="Link label" style={{ maxWidth: 200 }}
          onChange={(e) => setLabel(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addLink(); } }} />
        <button type="button" className={`${p.btn} ${p.btnSmall}`} disabled={!clean} onClick={addLink}>Add link</button>
      </div>
      {url && !clean && <span className={k.error} style={{ fontSize: 12 }}>That doesn’t look like a web address</span>}
    </div>
  );
}

/** An entry's pictures as thumbnails, files and links as chips. */
function AttachmentView({ list }: { list: WorkLogAttachment[] }) {
  if (!list.length) return null;
  return (
    <span className={k.attachList}>
      {list.map((a, i) => a.type === 'file' && a.mime.startsWith('image/') && a.url ? (
        <a key={a.path} href={a.url} target="_blank" rel="noreferrer" className={k.thumb}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={a.url} alt={a.name} />
        </a>
      ) : (
        <a key={a.type === 'file' ? a.path : `${a.url}-${i}`} href={a.type === 'file' ? a.url ?? '#' : a.url} target="_blank" rel="noreferrer" className={k.linkChip}>
          {a.type === 'link' ? linkLabel(a) : a.name} ↗
        </a>
      ))}
    </span>
  );
}

function EditEntry({ entry, tasks, busy, uploading, onFiles, onSave, onCancel }: {
  entry: WorkLogEntry; tasks: ProjectTask[]; busy: boolean; uploading: boolean;
  onFiles: (l: FileList | null, onto: (a: WorkLogAttachment) => void) => void;
  onSave: (patch: { worked_on: string; minutes: number; description: string; task_id: string | null; shared: boolean; attachments?: WorkLogAttachment[] }) => void;
  onCancel: () => void;
}) {
  const [day, setDay] = useState(entry.worked_on);
  const [hours, setHours] = useState(hoursInput(entry.minutes));
  const [text, setText] = useState(entry.description);
  const [taskId, setTaskId] = useState(entry.task_id ?? '');
  const [shared, setShared] = useState(entry.shared);
  const [files, setFiles] = useState<WorkLogAttachment[]>(entry.attachments ?? []);
  const minutes = parseHours(hours);
  const ok = !!day && !!minutes && !!text.trim() && !uploading;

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
      <Attachments list={files} onChange={setFiles} uploading={uploading} onFiles={(l) => onFiles(l, (a) => setFiles((cur) => [...cur, a]))} />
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
          onClick={() => minutes && onSave({ worked_on: day, minutes, description: text.trim(), task_id: taskId || null, shared, ...(entry.attachments !== undefined || files.length ? { attachments: files.map(stripUrl) } : {}) })}>Save</button>
      </div>
    </li>
  );
}
