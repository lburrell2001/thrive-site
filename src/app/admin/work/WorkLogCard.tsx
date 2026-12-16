'use client';

// A project's work log (migrations 089, 092), built around the daily habit:
// one composer — type what you did, pick the hours, paste or drop pictures,
// tick what it finished, nudge the progress bar, ⌘↵ — then the feed of every
// day's work, and a bar that stays in view while the client hasn't been
// emailed the latest entries. Shared entries show on the client's My Projects.

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import p from '../proposals/proposals.module.css';
import w from '../crm/workspace.module.css';
import k from './work.module.css';
import { apiGet, apiSend, formatDate } from '../proposals/adminApi';
import type { ProjectTask } from '@/lib/projectWork';
import {
  LOG_FILE_MAX, LOG_FILE_TYPES, byDay, cleanUrl, dallasToday, dayLabel, hoursInput, hoursText, linkLabel, parseHours, totalMinutes,
  type WorkLogAttachment, type WorkLogEntry,
} from '@/lib/workLog';

type Act = (body: Record<string, unknown>, done?: string) => Promise<boolean>;

const QUICK = ['0.5', '1', '1.5', '2', '3', '4'];

const shiftDay = (iso: string, by: number) => {
  const d = new Date(`${iso}T12:00:00`);
  d.setDate(d.getDate() + by);
  return d.toISOString().slice(0, 10);
};

function weekStart(): string {
  const d = new Date(`${dallasToday()}T12:00:00`);
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
  return d.toISOString().slice(0, 10);
}

/** What the server stores: no preview link. */
const stripUrl = (a: WorkLogAttachment): WorkLogAttachment => (a.type === 'file' ? { type: 'file', path: a.path, name: a.name, size: a.size, mime: a.mime } : a);

export default function WorkLogCard({ projectId, log, tasks, ready, busy, clientEmail, progress, act, notify }: {
  projectId: string; log: WorkLogEntry[]; tasks: ProjectTask[]; ready: boolean; busy: boolean; clientEmail: string | null;
  /** The project's progress bar now. */
  progress: number;
  act: Act; notify: (msg: string, kind?: 'error') => void;
}) {
  const [uploading, setUploading] = useState(0);

  async function upload(list: File[], onto: (a: WorkLogAttachment) => void) {
    for (const file of list) {
      if (!LOG_FILE_TYPES[file.type]) { notify(`${file.name}: pictures (PNG, JPG, WebP, GIF) and PDFs only`, 'error'); continue; }
      if (file.size > LOG_FILE_MAX) { notify(`${file.name} is over 15 MB`, 'error'); continue; }
      setUploading((n) => n + 1);
      try {
        const { signedUrl, path } = await apiSend<{ signedUrl: string; path: string }>(`/api/work/${projectId}`, 'POST', {
          action: 'log_upload_url', name: file.name || 'pasted-picture.png', mime: file.type, size: file.size,
        });
        const up = await fetch(signedUrl, { method: 'PUT', headers: { 'Content-Type': file.type }, body: file });
        if (!up.ok) throw new Error(`upload failed (${up.status})`);
        onto({ type: 'file', path, name: file.name || 'Picture', size: file.size, mime: file.type, url: URL.createObjectURL(file) });
      } catch (e) {
        notify(`${file.name || 'The picture'} didn’t upload${e instanceof Error ? `: ${e.message}` : ''}`, 'error');
      }
      setUploading((n) => n - 1);
    }
  }

  const unsent = log.filter((e) => e.shared && !e.sent_at);

  return (
    <div className={k.logCol}>
      {!ready && <p className={k.prompt}>Run migration 089 in Supabase to start the work log.</p>}
      <Composer projectId={projectId} tasks={tasks} busy={busy || !ready} progress={progress} uploading={uploading > 0}
        upload={upload} act={act} />
      <Feed log={log} tasks={tasks} busy={busy} uploading={uploading > 0} upload={upload} act={act} />
      {unsent.length > 0 && <UpdateBar unsent={unsent} clientEmail={clientEmail} busy={busy} act={act} />}
    </div>
  );
}

// ─────────────────────────────────────────────────────────── composer

function Composer({ projectId, tasks, busy, progress, uploading, upload, act }: {
  projectId: string; tasks: ProjectTask[]; busy: boolean; progress: number; uploading: boolean;
  upload: (files: File[], onto: (a: WorkLogAttachment) => void) => Promise<void>; act: Act;
}) {
  const draftKey = `thrive-worklog-${projectId}`;
  const [text, setText] = useState('');
  const [hours, setHours] = useState('');
  const [day, setDay] = useState(dallasToday);
  const [files, setFiles] = useState<WorkLogAttachment[]>([]);
  const [finished, setFinished] = useState<string[]>([]);
  const [moveTo, setMoveTo] = useState<number | null>(null);
  const [shared, setShared] = useState(true);
  const [linkOpen, setLinkOpen] = useState(false);
  const [link, setLink] = useState('');
  const [over, setOver] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const box = useRef<HTMLTextAreaElement>(null);

  // The typed words and hours survive a reload or a wander off the page.
  useEffect(() => {
    const t = setTimeout(() => {
      try {
        const saved = JSON.parse(localStorage.getItem(draftKey) ?? 'null') as { text?: string; hours?: string } | null;
        if (saved?.text) setText(saved.text);
        if (saved?.hours) setHours(saved.hours);
      } catch { /* no draft */ }
    }, 0);
    return () => clearTimeout(t);
  }, [draftKey]);
  useEffect(() => {
    if (text || hours) localStorage.setItem(draftKey, JSON.stringify({ text, hours }));
    else localStorage.removeItem(draftKey);
  }, [draftKey, text, hours]);

  const today = dallasToday();
  const yesterday = shiftDay(today, -1);
  const minutes = parseHours(hours);
  const custom = !!hours && !QUICK.includes(hours);
  const openTasks = tasks.filter((t) => !t.done_at);
  const missing = !text.trim() ? 'Say what you did' : !minutes ? 'Pick the hours' : null;
  const canLog = !missing && !uploading && !busy && day <= today;
  const addFiles = (list: File[]) => upload(list, (a) => setFiles((cur) => [...cur, a]));
  // Ticking everything left finishes the checklist: suggest 100%.
  const finishesAll = openTasks.length > 0 && finished.length === openTasks.length;

  async function submit() {
    if (!canLog) return;
    const saved = await act({
      action: 'add_log', worked_on: day, minutes, description: text.trim(), shared,
      task_id: finished[0] ?? null, done_task_ids: finished, attachments: files.map(stripUrl), progress: moveTo,
    }, moveTo === 100 || finishesAll ? 'Logged. The project is at 100%: send the completion summary.' : shared ? 'Logged. The client can see it in My Projects.' : 'Logged, just for you.');
    if (saved) {
      setText(''); setHours(''); setFiles([]); setFinished([]); setMoveTo(null); setDay(today); setLink(''); setLinkOpen(false);
      box.current?.focus();
    }
  }

  function addLink() {
    const url = cleanUrl(link);
    if (!url) return;
    setFiles((cur) => [...cur, { type: 'link', url, label: '' }]);
    setLink(''); setLinkOpen(false);
  }

  return (
    <section
      className={`${k.card} ${k.composer} ${over ? k.composerOver : ''}`}
      onDragOver={(e) => { if (e.dataTransfer.types.includes('Files')) { e.preventDefault(); setOver(true); } }}
      onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setOver(false); }}
      onDrop={(e) => { if (e.dataTransfer.files.length) { e.preventDefault(); setOver(false); void addFiles(Array.from(e.dataTransfer.files)); } }}
    >
      <textarea
        ref={box}
        className={k.composerText}
        value={text}
        rows={3}
        placeholder={day === today ? 'What did you work on today?' : `What did you work on ${dayLabel(day)}?`}
        aria-label="What you did"
        onChange={(e) => setText(e.target.value)}
        onPaste={(e) => {
          const pics = Array.from(e.clipboardData.files).filter((f) => f.type.startsWith('image/'));
          if (pics.length) { e.preventDefault(); void addFiles(pics); }
        }}
        onKeyDown={(e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); void submit(); } }}
      />

      {(files.length > 0 || uploading) && (
        <div className={k.attachList}>
          {files.map((a, i) => <AttachmentChip key={a.type === 'file' ? a.path : `${a.url}-${i}`} a={a} onRemove={() => setFiles(files.filter((_, j) => j !== i))} />)}
          {uploading && <span className={k.attachItem}><span className={k.attachIcon}>…</span><span className={k.attachName}>Uploading</span></span>}
        </div>
      )}

      {linkOpen && (
        <div className={k.linkRow}>
          <input className={p.input} autoFocus value={link} placeholder="Paste a link, e.g. their staging site" aria-label="Link"
            onChange={(e) => setLink(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addLink(); } if (e.key === 'Escape') setLinkOpen(false); }} />
          <button type="button" className={`${p.btn} ${p.btnSmall}`} disabled={!cleanUrl(link)} onClick={addLink}>Add</button>
        </div>
      )}

      <div className={k.composerRow}>
        <span className={k.rowLabel}>Hours</span>
        <span className={k.chips}>
          {QUICK.map((q) => (
            <button key={q} type="button" className={`${k.chip} ${hours === q ? k.chipOn : ''}`} aria-pressed={hours === q} onClick={() => setHours(hours === q ? '' : q)}>{q}</button>
          ))}
          <input className={`${k.chipInput} ${custom ? k.chipInputOn : ''}`} value={custom ? hours : ''} placeholder="Other" aria-label="Other hours, e.g. 1:15"
            onChange={(e) => setHours(e.target.value)} aria-invalid={custom && !minutes} />
        </span>
      </div>

      <div className={k.composerRow}>
        <span className={k.rowLabel}>Day</span>
        <span className={k.chips}>
          <button type="button" className={`${k.chip} ${day === today ? k.chipOn : ''}`} onClick={() => setDay(today)}>Today</button>
          <button type="button" className={`${k.chip} ${day === yesterday ? k.chipOn : ''}`} onClick={() => setDay(yesterday)}>Yesterday</button>
          <label className={`${k.chip} ${day !== today && day !== yesterday ? k.chipOn : ''}`} style={{ position: 'relative' }}>
            {day !== today && day !== yesterday ? dayLabel(day).replace(/^\w+, /, '') : 'Earlier…'}
            <input type="date" className={k.hiddenDate} value={day} max={today} aria-label="Pick the day" onChange={(e) => e.target.value && setDay(e.target.value)} />
          </label>
        </span>
      </div>

      {openTasks.length > 0 && (
        <div className={k.composerRow}>
          <span className={k.rowLabel}>Finished</span>
          <span className={k.chips}>
            {openTasks.map((t) => {
              const on = finished.includes(t.id);
              return (
                <button key={t.id} type="button" className={`${k.chip} ${on ? k.chipDone : ''}`} aria-pressed={on}
                  onClick={() => setFinished(on ? finished.filter((x) => x !== t.id) : [...finished, t.id])}>
                  {on ? '✓ ' : ''}{t.title}
                </button>
              );
            })}
          </span>
        </div>
      )}

      <div className={k.composerRow}>
        <span className={k.rowLabel}>Progress</span>
        <span className={k.progressInline}>
          <input type="range" min={0} max={100} step={5} value={moveTo ?? (finishesAll ? 100 : progress)} aria-label="Progress after this"
            onChange={(e) => setMoveTo(Number(e.target.value) === progress ? null : Number(e.target.value))} />
          <strong>{moveTo ?? (finishesAll ? 100 : progress)}%</strong>
          {moveTo !== null
            ? <button type="button" className={k.textBtn} onClick={() => setMoveTo(null)}>Keep {progress}%</button>
            : <span className={w.muted} style={{ fontSize: 12 }}>{finishesAll ? 'Finishing the checklist takes it to 100%' : 'Drag to move the client’s bar'}</span>}
        </span>
      </div>

      <div className={k.composerFoot}>
        <input ref={fileInput} type="file" accept={Object.keys(LOG_FILE_TYPES).join(',')} multiple hidden
          onChange={(e) => { void addFiles(Array.from(e.target.files ?? [])); e.target.value = ''; }} />
        <button type="button" className={k.toolBtn} onClick={() => fileInput.current?.click()} title="Or paste / drop pictures into the box">+ Pictures</button>
        <button type="button" className={k.toolBtn} onClick={() => setLinkOpen((v) => !v)}>+ Link</button>
        <label className={k.toggle}>
          <input type="checkbox" checked={shared} onChange={(e) => setShared(e.target.checked)} />
          <span>{shared ? 'Client sees this' : 'Only you'}</span>
        </label>
        <span className={k.footHint}>{missing ?? (uploading ? 'Uploading…' : '⌘↵ to log')}</span>
        <button type="button" className={`${p.btn} ${p.btnPrimary}`} disabled={!canLog} onClick={submit}>
          Log{minutes ? ` ${hoursText(minutes)}` : ''}
        </button>
      </div>
    </section>
  );
}

function AttachmentChip({ a, onRemove }: { a: WorkLogAttachment; onRemove: () => void }) {
  const name = a.type === 'link' ? linkLabel(a) : a.name;
  return (
    <span className={k.attachItem}>
      {a.type === 'file' && a.mime.startsWith('image/') && a.url
        // eslint-disable-next-line @next/next/no-img-element
        ? <img src={a.url} alt="" />
        : <span className={k.attachIcon}>{a.type === 'link' ? '↗' : 'PDF'}</span>}
      <span className={k.attachName}>{name}</span>
      <button type="button" className={k.iconBtn} aria-label={`Remove ${name}`} onClick={onRemove}>×</button>
    </span>
  );
}

// ─────────────────────────────────────────────────────────────── feed

function Feed({ log, tasks, busy, uploading, upload, act, compact = false }: {
  log: WorkLogEntry[]; tasks: ProjectTask[]; busy: boolean; uploading: boolean;
  upload: (files: File[], onto: (a: WorkLogAttachment) => void) => Promise<void>; act: Act;
  /** On the Client tab: no heading, the last 5 days until "Show all". */
  compact?: boolean;
}) {
  const [editing, setEditing] = useState<string | null>(null);
  const [showAll, setShowAll] = useState(false);
  const days = byDay(log);
  const limit = compact ? 5 : 10;
  const shown = showAll ? days : days.slice(0, limit);
  const total = totalMinutes(log);
  const week = totalMinutes(log.filter((e) => e.worked_on >= weekStart()));
  const taskTitle = (id: string | null) => tasks.find((t) => t.id === id)?.title ?? null;

  if (!days.length) return <p className={k.feedEmpty}>Nothing logged yet. Your first entry shows up here, and in the client’s portal.</p>;

  return (
    <section className={k.feed} aria-label="Work log">
      <div className={k.feedHead}>
        {compact ? <span /> : <h2 className={k.cardTitle}>Work log</h2>}
        <span className={k.logTotals}>
          <span className={k.pillBlue}>{hoursText(total)} total</span>
          {week > 0 && <span className={k.pillGreen}>{hoursText(week)} this week</span>}
          <span className={k.pillBlack}>{days.length} day{days.length === 1 ? '' : 's'}</span>
        </span>
      </div>
      {shown.map((d) => (
        <div key={d.day} className={k.day}>
          <div className={k.dayHead}>
            <span>{d.day === dallasToday() ? 'Today' : d.day === shiftDay(dallasToday(), -1) ? 'Yesterday' : dayLabel(d.day)}</span>
            <span className={k.pillBlack}>{hoursText(d.minutes)}</span>
          </div>
          <ul className={k.entries}>
            {d.entries.map((e) => editing === e.id ? (
              <EditEntry key={e.id} entry={e} tasks={tasks} busy={busy} uploading={uploading} upload={upload}
                onCancel={() => setEditing(null)}
                onSave={async (patch) => { if (await act({ action: 'update_log', log_id: e.id, ...patch }, 'Saved.')) setEditing(null); }}
                onDelete={async () => { if (await act({ action: 'delete_log', log_id: e.id }, 'Deleted.')) setEditing(null); }} />
            ) : (
              <li key={e.id} className={k.entry}>
                <span className={k.entryHours}>{hoursText(e.minutes)}</span>
                <span className={k.entryText}>
                  {e.description}
                  <AttachmentView list={e.attachments ?? []} />
                  <span className={k.entryMeta}>
                    {typeof e.progress === 'number' && <span className={k.flagPink}>{e.progress}% complete</span>}
                    {taskTitle(e.task_id) && <span>For: {taskTitle(e.task_id)}</span>}
                    {!e.shared ? <span className={k.flagDone}>Only you</span>
                      : e.sent_at ? <span>Emailed {formatDate(e.sent_at)}</span>
                      : <span>In their portal · not emailed yet</span>}
                  </span>
                </span>
                <button type="button" className={k.textBtn} onClick={() => setEditing(e.id)} aria-label={`Edit: ${e.description.slice(0, 40)}`}>Edit</button>
              </li>
            ))}
          </ul>
        </div>
      ))}
      {days.length > limit && (
        <button type="button" className={`${p.btn} ${p.btnSmall}`} style={{ justifySelf: 'start' }} onClick={() => setShowAll((v) => !v)}>
          {showAll ? `Show the last ${limit} days` : `Show all ${days.length} days`}
        </button>
      )}
    </section>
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

function EditEntry({ entry, tasks, busy, uploading, upload, onSave, onCancel, onDelete }: {
  entry: WorkLogEntry; tasks: ProjectTask[]; busy: boolean; uploading: boolean;
  upload: (files: File[], onto: (a: WorkLogAttachment) => void) => Promise<void>;
  onSave: (patch: Record<string, unknown>) => void;
  onCancel: () => void; onDelete: () => void;
}) {
  const [day, setDay] = useState(entry.worked_on);
  const [hours, setHours] = useState(hoursInput(entry.minutes));
  const [text, setText] = useState(entry.description);
  const [taskId, setTaskId] = useState(entry.task_id ?? '');
  const [shared, setShared] = useState(entry.shared);
  const [files, setFiles] = useState<WorkLogAttachment[]>(entry.attachments ?? []);
  const [link, setLink] = useState('');
  const fileInput = useRef<HTMLInputElement>(null);
  const minutes = parseHours(hours);
  const ok = !!day && !!minutes && !!text.trim() && !uploading;

  function save() {
    if (!ok || !minutes) return;
    onSave({
      worked_on: day, minutes, description: text.trim(), task_id: taskId || null, shared,
      ...(entry.attachments !== undefined || files.length ? { attachments: files.map(stripUrl) } : {}),
    });
  }

  return (
    <li className={k.editEntry} onKeyDown={(e) => { if (e.key === 'Escape') onCancel(); if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) save(); }}>
      <textarea className={k.composerText} rows={2} value={text} autoFocus onChange={(e) => setText(e.target.value)} aria-label="What you did"
        onPaste={(e) => {
          const pics = Array.from(e.clipboardData.files).filter((f) => f.type.startsWith('image/'));
          if (pics.length) { e.preventDefault(); void upload(pics, (a) => setFiles((cur) => [...cur, a])); }
        }} />
      {files.length > 0 && (
        <div className={k.attachList}>
          {files.map((a, i) => <AttachmentChip key={a.type === 'file' ? a.path : `${a.url}-${i}`} a={a} onRemove={() => setFiles(files.filter((_, j) => j !== i))} />)}
        </div>
      )}
      <div className={k.composerRow}>
        <span className={k.rowLabel}>Hours</span>
        <input className={k.chipInput} style={{ width: 80 }} value={hours} onChange={(e) => setHours(e.target.value)} aria-label="Hours" aria-invalid={!minutes} />
        <span className={k.rowLabel}>Day</span>
        <input type="date" className={k.chipInput} style={{ width: 150 }} value={day} max={dallasToday()} onChange={(e) => setDay(e.target.value)} aria-label="Day" />
        {tasks.length > 0 && (
          <select className={k.chipInput} style={{ width: "auto", maxWidth: 260 }} value={taskId} aria-label="Checklist item" onChange={(e) => setTaskId(e.target.value)}>
            <option value="">No checklist item</option>
            {tasks.map((t) => <option key={t.id} value={t.id}>{t.title}</option>)}
          </select>
        )}
      </div>
      <div className={k.composerFoot}>
        <input ref={fileInput} type="file" accept={Object.keys(LOG_FILE_TYPES).join(',')} multiple hidden
          onChange={(e) => { void upload(Array.from(e.target.files ?? []), (a) => setFiles((cur) => [...cur, a])); e.target.value = ''; }} />
        <button type="button" className={k.toolBtn} onClick={() => fileInput.current?.click()}>+ Pictures</button>
        <input className={k.chipInput} value={link} placeholder="+ Link" aria-label="Add a link" style={{ width: 170 }}
          onChange={(e) => setLink(e.target.value)}
          onKeyDown={(e) => { const url = cleanUrl(link); if (e.key === 'Enter' && url) { e.preventDefault(); setFiles((cur) => [...cur, { type: 'link', url, label: '' }]); setLink(''); } }} />
        <label className={k.toggle}>
          <input type="checkbox" checked={shared} onChange={(e) => setShared(e.target.checked)} />
          <span>{shared ? 'Client sees this' : 'Only you'}</span>
        </label>
        <button type="button" className={k.dangerText} disabled={busy}
          onClick={() => { if (window.confirm(`Delete this entry${(entry.attachments ?? []).some((a) => a.type === 'file') ? ' and its pictures' : ''}?`)) onDelete(); }}>Delete</button>
        <span className={k.footHint}>Esc to cancel</span>
        <button type="button" className={`${p.btn} ${p.btnSmall}`} onClick={onCancel}>Cancel</button>
        <button type="button" className={`${p.btn} ${p.btnPrimary} ${p.btnSmall}`} disabled={busy || !ok} onClick={save}>Save</button>
      </div>
    </li>
  );
}

// ───────────────────────────────────────────────────────── update bar

/** Stays in view while there are shared entries the client hasn't been emailed. */
function UpdateBar({ unsent, clientEmail, busy, act }: { unsent: WorkLogEntry[]; clientEmail: string | null; busy: boolean; act: Act }) {
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState('');
  const mins = totalMinutes(unsent);
  const days = byDay(unsent).length;

  async function send() {
    if (await act({ action: 'send_update', note: note.trim() || undefined }, `Update emailed to ${clientEmail ?? 'the client'}.`)) { setNote(''); setOpen(false); }
  }

  return (
    <div className={k.updateBar} role="region" aria-label="Email the client an update">
      <div className={k.updateMain}>
        <span>
          <strong>{unsent.length} new entr{unsent.length === 1 ? 'y' : 'ies'}</strong> · {hoursText(mins)}{days > 1 ? ` over ${days} days` : ''} · not emailed yet
        </span>
        {open ? (
          <button type="button" className={k.textBtnLight} onClick={() => setOpen(false)}>Not now</button>
        ) : (
          <button type="button" className={`${p.btn} ${p.btnSmall}`} disabled={busy || !clientEmail} onClick={() => setOpen(true)}>
            {clientEmail ? 'Email the update' : 'No email on file'}
          </button>
        )}
      </div>
      {open && (
        <div className={k.updateMain}>
          <input className={p.input} value={note} autoFocus placeholder="Add a note (optional)" aria-label="Note with the update"
            onChange={(e) => setNote(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); void send(); } }} />
          <button type="button" className={`${p.btn} ${p.btnSmall}`} disabled={busy} onClick={send}>Send to {clientEmail}</button>
        </div>
      )}
    </div>
  );
}

// ──────────────────────────────────────── on the client's Client tab

/**
 * A project's work log where the client's profile shows it (the Client tab):
 * the same feed (edit in place) and "Email the update" bar, with a link to the
 * project's Work in progress page for logging.
 */
export function ProjectWorkLog({ projectId, notify, onChange }: {
  projectId: string; notify: (msg: string, tone?: 'ok' | 'error') => void;
  /** After a change (the client tab reloads its project). */
  onChange?: () => void;
}) {
  const [data, setData] = useState<{ log: WorkLogEntry[]; tasks: ProjectTask[]; log_ready: boolean; client: { email: string | null } } | null>(null);
  const [busy, setBusy] = useState(false);
  const [uploading, setUploading] = useState(0);

  const load = useCallback(async () => {
    try { setData(await apiGet(`/api/work/${projectId}`)); } catch { setData(null); }
  }, [projectId]);
  useEffect(() => { const t = setTimeout(() => { void load(); }, 0); return () => clearTimeout(t); }, [load]);

  const act: Act = async (body, done) => {
    setBusy(true);
    let ok = false;
    try {
      await apiSend(`/api/work/${projectId}`, 'POST', body);
      if (done) notify(done);
      ok = true;
      await load();
      onChange?.();
    } catch (e) {
      notify(e instanceof Error ? e.message : 'Could not save', 'error');
    }
    setBusy(false);
    return ok;
  };

  async function upload(list: File[], onto: (a: WorkLogAttachment) => void) {
    for (const file of list) {
      if (!LOG_FILE_TYPES[file.type] || file.size > LOG_FILE_MAX) { notify(`${file.name}: pictures or PDFs up to 15 MB`, 'error'); continue; }
      setUploading((n) => n + 1);
      try {
        const { signedUrl, path } = await apiSend<{ signedUrl: string; path: string }>(`/api/work/${projectId}`, 'POST', {
          action: 'log_upload_url', name: file.name || 'pasted-picture.png', mime: file.type, size: file.size,
        });
        const up = await fetch(signedUrl, { method: 'PUT', headers: { 'Content-Type': file.type }, body: file });
        if (!up.ok) throw new Error(`upload failed (${up.status})`);
        onto({ type: 'file', path, name: file.name || 'Picture', size: file.size, mime: file.type, url: URL.createObjectURL(file) });
      } catch (e) {
        notify(`${file.name || 'The picture'} didn’t upload${e instanceof Error ? `: ${e.message}` : ''}`, 'error');
      }
      setUploading((n) => n - 1);
    }
  }

  if (!data) return <p className={w.muted} style={{ margin: 0, fontSize: 12.5 }}>Loading the work log…</p>;
  if (!data.log_ready) return <p className={w.muted} style={{ margin: 0, fontSize: 12.5 }}>Run migration 089 in Supabase to start the work log.</p>;
  const unsent = data.log.filter((e) => e.shared && !e.sent_at);

  return (
    <div className={k.logCol} style={{ gap: 10 }}>
      {data.log.length === 0
        ? <p className={k.feedEmpty}>Nothing logged yet. <Link href={`/admin/work/${projectId}`}>Log today’s work</Link> and it shows here and in their portal.</p>
        : <Feed log={data.log} tasks={data.tasks} busy={busy} uploading={uploading > 0} upload={upload} act={act} compact />}
      {unsent.length > 0 && <UpdateBar unsent={unsent} clientEmail={data.client.email} busy={busy} act={act} />}
    </div>
  );
}
