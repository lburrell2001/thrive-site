'use client';

// Color palettes (migration 088), on the Client tab: ask a client for their
// colors, or send a palette for approval (built with the shared color picker).
// Each one shows where it stands — approved, declined with their reason, or
// the palette they made — with Accept theirs, Send a new version (started from
// theirs or yours), Remind, Reopen and Delete. Server: /api/admin/color-palettes.

import { useEffect, useState } from 'react';
import p from '../proposals/proposals.module.css';
import { apiGet, apiSend } from '../proposals/adminApi';
import { lastRemindedLabel } from '../ReminderDialog';
import type { ReminderTarget } from '@/lib/reminders';
import PaletteEditor, { PaletteView } from '@/components/palette/PaletteEditor';
import {
  STATUS_LABEL, isFinal, paletteText,
  type ColorPalette, type PaletteKind, type PaletteStatus, type Swatch,
} from '@/lib/colorPalettes';

const FONT = 'var(--a-font)';
const PILL: Record<PaletteStatus, { bg: string; fg: string }> = {
  open: { bg: '#fd6100', fg: '#ffffff' },
  submitted: { bg: '#3943b7', fg: '#ffffff' },
  declined: { bg: '#e30585', fg: '#ffffff' },
  approved: { bg: '#0cf574', fg: '#0a0a0a' },
  accepted: { bg: '#0a0a0a', fg: '#ffffff' },
};
const ACTION_LABEL = { sent: 'You sent', approved: 'They approved', declined: 'They declined', submitted: 'They sent', accepted: 'You accepted theirs', reopened: 'You reopened' } as const;

const day = (d: string) => new Date(d).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });

export default function ColorPalettesSection({ clientId, projects, reminders, remind }: {
  clientId: string;
  projects: { id: string; name: string }[];
  reminders?: { target_type: string; target_id: string | null; created_at: string }[];
  remind: (target: ReminderTarget, title: string) => void;
}) {
  const [palettes, setPalettes] = useState<ColorPalette[] | null>(null);
  const [building, setBuilding] = useState<PaletteKind | null>(null);
  const [title, setTitle] = useState('');
  const [colors, setColors] = useState<Swatch[]>([]);
  const [projectId, setProjectId] = useState('');
  const [note, setNote] = useState('');
  const [notify, setNotify] = useState(true);
  const [open, setOpen] = useState<string | null>(null);
  const [revising, setRevising] = useState<{ id: string; colors: Swatch[]; note: string } | null>(null);
  const [busy, setBusy] = useState('');
  const [msg, setMsg] = useState<{ text: string; tone: 'ok' | 'error' } | null>(null);
  const [tick, setTick] = useState(0);
  const load = () => setTick((t) => t + 1);

  useEffect(() => {
    let off = false;
    apiGet<{ palettes: ColorPalette[] }>(`/api/admin/color-palettes?client=${clientId}`)
      .then((r) => { if (!off) setPalettes(r.palettes); })
      .catch((e) => { if (!off) { setPalettes([]); setMsg({ text: e instanceof Error ? e.message : 'Could not load palettes', tone: 'error' }); } });
    return () => { off = true; };
  }, [clientId, tick]);

  function start(kind: PaletteKind) {
    setBuilding(kind);
    setTitle(kind === 'request' ? 'Your brand colors' : 'Your color palette');
    setColors([]);
    setProjectId(projects.length === 1 ? projects[0].id : '');
    setNote('');
    setNotify(true);
    setMsg(null);
  }

  async function create() {
    if (!building || !title.trim() || (building === 'proposal' && !colors.length)) return;
    setBusy('create');
    try {
      const r = await apiSend<{ id: string; notified: string | null }>('/api/admin/color-palettes', 'POST', {
        clientId, projectId: projectId || null, kind: building, title: title.trim(), note: note.trim() || null, colors, notify,
      });
      setMsg({ text: `${building === 'request' ? 'Asked for their colors.' : 'Palette sent for approval.'}${r.notified ? ` ${r.notified}.` : ''}`, tone: 'ok' });
      setBuilding(null);
      setOpen(r.id);
      load();
    } catch (e) {
      setMsg({ text: e instanceof Error ? e.message : 'Could not send', tone: 'error' });
    }
    setBusy('');
  }

  async function act(pal: ColorPalette, body: Record<string, unknown>, ok: string) {
    setBusy(pal.id);
    try {
      const r = await apiSend<{ notified: string | null }>(`/api/admin/color-palettes/${pal.id}`, 'PATCH', body);
      setMsg({ text: `${ok}${r.notified ? ` ${r.notified}.` : ''}`, tone: 'ok' });
      load();
      return true;
    } catch (e) {
      setMsg({ text: e instanceof Error ? e.message : 'Could not update', tone: 'error' });
      return false;
    } finally {
      setBusy('');
    }
  }

  async function remove(pal: ColorPalette) {
    if (!window.confirm(`Delete “${pal.title}”? Their answers to it go too. This can’t be undone.`)) return;
    setBusy(pal.id);
    try { await apiSend(`/api/admin/color-palettes/${pal.id}`, 'DELETE'); load(); }
    catch (e) { setMsg({ text: e instanceof Error ? e.message : 'Could not delete', tone: 'error' }); }
    setBusy('');
  }

  async function copy(colorsToCopy: Swatch[]) {
    try { await navigator.clipboard.writeText(paletteText(colorsToCopy)); setMsg({ text: 'Copied the hex codes.', tone: 'ok' }); }
    catch { setMsg({ text: 'Couldn’t copy. Select the codes by hand.', tone: 'error' }); }
  }

  const box: React.CSSProperties = { border: '1px solid var(--a-border)', borderRadius: 10, padding: '12px 14px' };
  const small: React.CSSProperties = { fontFamily: FONT, fontSize: 12, color: 'var(--a-muted)' };
  const label: React.CSSProperties = { display: 'grid', gap: 4, fontSize: 12.5, fontWeight: 600 };
  const sub: React.CSSProperties = { fontSize: 12.5, fontWeight: 700, margin: '0 0 6px' };
  const waiting = palettes?.filter((x) => !isFinal(x.status)).length ?? 0;

  return (
    <div style={{ fontFamily: FONT }} id="client-color-palettes">
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12, gap: 12, flexWrap: 'wrap' }}>
        <div>
          <h3 style={{ fontSize: 13, fontWeight: 800, margin: '0 0 4px' }}>Color Palettes</h3>
          <div style={small}>Ask for their colors, or send a palette to approve{palettes && palettes.length > 0 ? ` · ${waiting} open` : ''}</div>
        </div>
        {!building && (
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            <button type="button" className={p.btn} onClick={() => start('request')} disabled={!palettes}>+ Request a palette</button>
            <button type="button" className={`${p.btn} ${p.btnPrimary}`} onClick={() => start('proposal')} disabled={!palettes}>+ Send a palette</button>
          </div>
        )}
      </div>

      {msg && <p style={{ fontSize: 13, margin: '0 0 10px', color: msg.tone === 'error' ? 'var(--a-danger)' : '#141414' }}>{msg.text}</p>}

      {building && (
        <div style={{ ...box, background: 'var(--a-surface-2)', marginBottom: 12, display: 'grid', gap: 12 }}>
          <p style={{ margin: 0, fontSize: 13.5 }}>
            {building === 'request'
              ? 'They’ll build a palette with the color picker in their portal and send it to you.'
              : 'They can approve it, decline it with a reason, or make their own version from yours or from scratch.'}
          </p>
          <label style={label}>
            Name it
            <input className={p.input} value={title} onChange={(e) => setTitle(e.target.value)} maxLength={160} />
          </label>
          {building === 'proposal' && (
            <div style={label}>
              The palette
              <PaletteEditor idPrefix="admin-new" value={colors} onChange={setColors} />
            </div>
          )}
          {projects.length > 0 ? (
            <label style={{ ...label, maxWidth: 320 }}>
              For project
              <select className={p.select} value={projectId} onChange={(e) => setProjectId(e.target.value)} required>
                <option value="" disabled>Pick a project…</option>
                {projects.map((pr) => <option key={pr.id} value={pr.id}>{pr.name}</option>)}
              </select>
            </label>
          ) : <p style={{ margin: 0, fontSize: 13, color: '#e30585' }}>Add a project for them first: everything you send is filed under one.</p>}
          <label style={label}>
            A note from you (optional)
            <textarea className={p.input} rows={2} value={note} onChange={(e) => setNote(e.target.value)} maxLength={2000}
              placeholder={building === 'request' ? 'e.g. Include the colors you use now, and any you love' : 'e.g. Why these colors, and how they’ll be used'} />
          </label>
          <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13 }}>
            <input type="checkbox" checked={notify} onChange={(e) => setNotify(e.target.checked)} />
            Email them (and text them if they’ve opted in)
          </label>
          <div style={{ display: 'flex', gap: 8 }}>
            <button type="button" className={`${p.btn} ${p.btnPrimary}`} disabled={!title.trim() || (building === 'proposal' && !colors.length) || !projectId || busy === 'create'} onClick={create}>
              {busy === 'create' ? 'Sending…' : building === 'request' ? (notify ? 'Send request' : 'Save request') : (notify ? 'Send for approval' : 'Save palette')}
            </button>
            <button type="button" className={p.btn} onClick={() => setBuilding(null)}>Cancel</button>
          </div>
        </div>
      )}

      {palettes === null && <p style={small}>Loading…</p>}
      {palettes && palettes.length === 0 && !building && <p style={{ fontSize: 14, color: '#bfbfbf', margin: 0 }}>No palettes yet.</p>}

      <div style={{ display: 'grid', gap: 8 }}>
        {palettes?.map((pal) => {
          const c = PILL[pal.status];
          const expanded = open === pal.id;
          const reminded = pal.status === 'open' ? lastRemindedLabel(reminders, 'color_palette', pal.id) : null;
          const shown = pal.status === 'submitted' || pal.status === 'accepted' ? pal.client_colors : pal.colors;
          return (
            <div key={pal.id} style={box}>
              <button type="button" onClick={() => setOpen(expanded ? null : pal.id)} style={{ all: 'unset', cursor: 'pointer', display: 'block', width: '100%' }} aria-expanded={expanded}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                  <strong style={{ fontSize: 14 }}>{pal.title}</strong>
                  <span style={{ fontSize: 11, fontWeight: 700, padding: '2px 8px', borderRadius: 999, background: c.bg, color: c.fg }}>{STATUS_LABEL[pal.status]}</span>
                  <span style={small}>
                    {pal.kind === 'request' && !pal.colors.length ? 'Asked for theirs' : 'Sent for approval'}
                    {pal.project_name ? ` · ${pal.project_name}` : ''} · {day(pal.created_at)}
                    {pal.responded_at && pal.status !== 'open' ? ` · answered ${day(pal.responded_at)}` : ''}
                    {reminded ? ` · ${reminded}` : ''}
                  </span>
                  <span style={{ ...small, marginLeft: 'auto' }}>{expanded ? 'Hide' : 'Show'}</span>
                </div>
                {shown.length > 0 && <div style={{ marginTop: 8 }}><PaletteView colors={shown} size="sm" /></div>}
              </button>

              {expanded && (
                <div style={{ display: 'grid', gap: 12, marginTop: 12 }}>
                  {pal.note && <p style={{ ...small, margin: 0, whiteSpace: 'pre-wrap' }}>Your note: {pal.note}</p>}

                  {pal.colors.length > 0 && (
                    <div>
                      <p style={sub}>Your palette</p>
                      <PaletteView colors={pal.colors} />
                    </div>
                  )}
                  {pal.status === 'declined' && pal.decline_reason && (
                    <p style={{ margin: 0, fontSize: 13.5, borderLeft: '3px solid #e30585', paddingLeft: 10, whiteSpace: 'pre-wrap' }}>
                      <strong>Why they declined:</strong> {pal.decline_reason}
                    </p>
                  )}
                  {pal.client_colors.length > 0 && (
                    <div>
                      <p style={sub}>{pal.colors.length ? 'Their version' : 'Their palette'}</p>
                      <PaletteView colors={pal.client_colors} />
                      {pal.client_note && <p style={{ margin: '8px 0 0', fontSize: 13.5, whiteSpace: 'pre-wrap' }}>“{pal.client_note}”</p>}
                    </div>
                  )}

                  {revising?.id === pal.id && (
                    <div style={{ ...box, background: 'var(--a-surface-2)', display: 'grid', gap: 10 }}>
                      <p style={{ margin: 0, fontSize: 13.5, fontWeight: 600 }}>Your new version</p>
                      <PaletteEditor idPrefix={`admin-${pal.id}`} value={revising.colors} onChange={(next) => setRevising((r) => (r ? { ...r, colors: next } : r))} />
                      <textarea className={p.input} rows={2} value={revising.note} maxLength={2000} placeholder="A note (optional), e.g. what you changed"
                        onChange={(e) => setRevising((r) => (r ? { ...r, note: e.target.value } : r))} />
                      <div style={{ display: 'flex', gap: 8 }}>
                        <button type="button" className={`${p.btn} ${p.btnPrimary}`} disabled={!revising.colors.length || busy === pal.id}
                          onClick={async () => { if (await act(pal, { action: 'revise', colors: revising.colors, note: revising.note.trim() || null, notify: true }, 'Sent the new version for approval.')) setRevising(null); }}>
                          Send for approval
                        </button>
                        <button type="button" className={p.btn} onClick={() => setRevising(null)}>Cancel</button>
                      </div>
                    </div>
                  )}

                  {pal.history.length > 1 && (
                    <details>
                      <summary style={{ ...small, cursor: 'pointer' }}>History ({pal.history.length})</summary>
                      <ul style={{ listStyle: 'none', margin: '8px 0 0', padding: 0, display: 'grid', gap: 8 }}>
                        {pal.history.map((h, k) => (
                          <li key={k} style={{ display: 'grid', gap: 4 }}>
                            <span style={small}>{ACTION_LABEL[h.action] ?? h.action} · {day(h.at)}{h.note ? ` · “${h.note}”` : ''}</span>
                            {h.colors.length > 0 && <PaletteView colors={h.colors} size="sm" />}
                          </li>
                        ))}
                      </ul>
                    </details>
                  )}

                  <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center', borderTop: '1px solid var(--a-border)', paddingTop: 8 }}>
                    {projects.length > 0 && (
                      <select className={p.select} aria-label={`Project for ${pal.title}`} value={pal.project_id ?? ''} disabled={busy === pal.id}
                        onChange={(e) => { const id = e.target.value; const name = projects.find((x) => x.id === id)?.name; act(pal, { action: 'edit', projectId: id || null }, name ? `Filed “${pal.title}” under ${name}.` : `“${pal.title}” isn’t filed under a project now.`); }}
                        style={{ maxWidth: 220, fontSize: 12, padding: '4px 8px', minHeight: 0 }}>
                        <option value="" disabled>Not filed: pick a project</option>
                        {projects.map((pr) => <option key={pr.id} value={pr.id}>{pr.name}</option>)}
                      </select>
                    )}
                    {pal.status === 'submitted' && (
                      <button type="button" className={`${p.btn} ${p.btnSmall} ${p.btnPrimary}`} disabled={busy === pal.id}
                        onClick={() => act(pal, { action: 'accept', notify: true }, `Accepted their palette for “${pal.title}”.`)}>Accept theirs</button>
                    )}
                    {!isFinal(pal.status) && revising?.id !== pal.id && (
                      <button type="button" className={`${p.btn} ${p.btnSmall} ${pal.status === 'declined' ? p.btnPrimary : ''}`}
                        onClick={() => setRevising({ id: pal.id, colors: pal.client_colors.length ? pal.client_colors : pal.colors, note: '' })}>
                        {pal.colors.length ? 'Send a new version' : pal.client_colors.length ? 'Tweak theirs and send back' : 'Send a palette instead'}
                      </button>
                    )}
                    {pal.status === 'open' && <button type="button" className={`${p.btn} ${p.btnSmall}`} onClick={() => remind({ kind: 'color_palette', id: pal.id }, `Remind about ${pal.title}`)}>Remind</button>}
                    {isFinal(pal.status) && (
                      <button type="button" className={`${p.btn} ${p.btnSmall}`} disabled={busy === pal.id}
                        onClick={() => { if (window.confirm(`Reopen “${pal.title}” so they can change it? They’ll be told.`)) act(pal, { action: 'reopen', notify: true }, `Reopened “${pal.title}”.`); }}>Reopen</button>
                    )}
                    {shown.length > 0 && <button type="button" className={`${p.btn} ${p.btnSmall}`} onClick={() => copy(shown)}>Copy hex codes</button>}
                    <button type="button" className={`${p.btn} ${p.btnSmall} ${p.btnDanger}`} disabled={busy === pal.id} onClick={() => remove(pal)}>Delete</button>
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
