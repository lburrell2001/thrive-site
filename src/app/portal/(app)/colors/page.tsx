'use client';

// Color Palettes (migration 088): palettes Lauren sent for approval and the
// ones she asked the client to make. On hers they can Approve, say it's Not
// For Me (with a reason), or make their own version — starting from hers or
// from scratch — with the color picker; on a request they build one and send
// it. Drafts are kept in this browser until sent. Server: /api/portal/color-palettes.

import { Suspense, useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { portalApi } from '@/lib/portalApi';
import { portalTrack } from '@/lib/portalTrack';
import PaletteEditor, { PaletteView } from '@/components/palette/PaletteEditor';
import { cleanSwatches, isFinal, type ColorPalette, type Swatch } from '@/lib/colorPalettes';
import s from '@/components/questionnaire/questionnaire.module.css';

const fetchAll = () => portalApi<{ palettes: ColorPalette[] }>('/api/portal/color-palettes');
const shortDay = (d: string) => new Date(d).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });

export default function Page() {
  return <Suspense fallback={null}><ColorsPage /></Suspense>;
}

function ColorsPage() {
  const focus = useSearchParams().get('p');
  const [palettes, setPalettes] = useState<ColorPalette[] | null>(null);
  const [error, setError] = useState('');

  const load = async () => {
    try { setPalettes((await fetchAll()).palettes); setError(''); }
    catch (e) { setError(e instanceof Error ? e.message : 'Could not load your palettes'); }
  };
  useEffect(() => {
    fetchAll()
      .then((r) => setPalettes(r.palettes))
      .catch((e) => { setPalettes([]); setError(e instanceof Error ? e.message : 'Could not load your palettes'); });
  }, []);

  const scrolled = useRef(false);
  useEffect(() => {
    if (!focus || !palettes || scrolled.current) return;
    scrolled.current = true;
    setTimeout(() => document.getElementById(`pal-${focus}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 50);
  }, [focus, palettes]);

  const active = palettes?.filter((x) => !isFinal(x.status)) ?? [];
  const done = palettes?.filter((x) => isFinal(x.status)) ?? [];

  return (
    <div className={s.wrap} style={{ background: '#ffffff' }}>
      {error && <p className={s.err}>{error}</p>}
      {palettes === null && <p className={s.muted}>Loading…</p>}
      {palettes && palettes.length === 0 && !error && (
        <div className={`${s.card} ${s.thanks}`}>
          <h2 className={s.h2}>No Palettes Yet</h2>
          <p className={s.muted} style={{ fontSize: 15, maxWidth: 440, margin: '8px auto 0' }}>
            When I put colors together for you, or want to see the ones you have in mind, they’ll be here and I’ll email you.
          </p>
        </div>
      )}
      {active.map((pal) => <PaletteCard key={pal.id} pal={pal} reload={load} />)}
      {done.length > 0 && (
        <>
          {active.length > 0 && <h2 className={s.h2} style={{ marginTop: 8 }}>Set Palettes</h2>}
          {done.map((pal) => <PaletteCard key={pal.id} pal={pal} reload={load} />)}
        </>
      )}
    </div>
  );
}

type Mode = 'view' | 'edit' | 'decline' | 'approve';

function PaletteCard({ pal, reload }: { pal: ColorPalette; reload: () => Promise<void> }) {
  const draftKey = `thrive_palette_${pal.id}`;
  const isRequest = pal.colors.length === 0;
  const canAnswer = pal.status === 'open' || pal.status === 'declined' || pal.status === 'submitted';
  // A request still waiting opens straight into the picker.
  const [mode, setMode] = useState<Mode>(isRequest && pal.status === 'open' ? 'edit' : 'view');
  const [colors, setColors] = useState<Swatch[]>(() => {
    if (typeof window !== 'undefined') {
      try { const d = cleanSwatches(JSON.parse(localStorage.getItem(draftKey) ?? 'null')); if (d.length) return d; } catch { /* no draft */ }
    }
    return pal.client_colors.length ? pal.client_colors : [];
  });
  const [note, setNote] = useState(pal.client_note ?? '');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [done, setDone] = useState('');

  useEffect(() => {
    if (mode !== 'edit') return;
    try { if (colors.length) localStorage.setItem(draftKey, JSON.stringify(colors)); } catch { /* private mode */ }
  }, [colors, mode, draftKey]);

  function startEdit(from: 'mine' | 'theirs' | 'blank') {
    setColors(from === 'mine' ? pal.colors : from === 'theirs' ? pal.client_colors : []);
    setMode('edit');
    setErr('');
  }

  async function send(body: Record<string, unknown>, label: string, thanks: string) {
    setBusy(true);
    setErr('');
    try {
      await portalApi(`/api/portal/color-palettes/${pal.id}`, { body });
      void portalTrack('action', { label });
      try { localStorage.removeItem(draftKey); } catch { /* ignore */ }
      setDone(thanks);
      setMode('view');
      await reload();
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Could not send. Try again.');
    }
    setBusy(false);
  }

  const pill = pal.status === 'approved' ? { text: 'Approved', bg: '#0cf574', fg: '#0a0a0a' }
    : pal.status === 'accepted' ? { text: 'Your palette', bg: '#0a0a0a', fg: '#ffffff' }
    : pal.status === 'submitted' ? { text: 'Sent', bg: '#3943b7', fg: '#ffffff' }
    : pal.status === 'declined' ? { text: 'Being reworked', bg: '#e30585', fg: '#ffffff' }
    : { text: isRequest ? 'Pick your colors' : 'Waiting on you', bg: '#fd6100', fg: '#ffffff' };

  return (
    <section id={`pal-${pal.id}`} className={s.card} style={{ display: 'grid', gap: 16, scrollMarginTop: 16 }}>
      <div className={s.top}>
        <div style={{ minWidth: 0 }}>
          <h2 className={s.h2}>{pal.title}</h2>
          <p className={s.muted}>{pal.project_name ? `${pal.project_name} · ` : ''}{shortDay(pal.updated_at)}</p>
        </div>
        <span className={s.pill} style={{ background: pill.bg, color: pill.fg }}>{pill.text}</span>
      </div>
      {pal.note && <p style={{ margin: 0, fontSize: 15, lineHeight: 1.5, whiteSpace: 'pre-wrap', borderLeft: '3px solid #e30585', paddingLeft: 12 }}>{pal.note}</p>}

      {/* What they see before deciding. */}
      {mode !== 'edit' && (
        <>
          {pal.status === 'accepted' || (pal.status === 'submitted' && pal.client_colors.length) ? (
            <div style={{ display: 'grid', gap: 8 }}>
              <p className={s.prompt} style={{ margin: 0 }}>{pal.status === 'accepted' ? 'We’re going with your palette' : 'The palette you sent'}</p>
              <PaletteView colors={pal.client_colors} />
              {pal.client_note && <p className={s.muted} style={{ margin: 0, whiteSpace: 'pre-wrap' }}>Your note: {pal.client_note}</p>}
            </div>
          ) : pal.colors.length > 0 ? (
            <PaletteView colors={pal.colors} />
          ) : null}
          {pal.status === 'submitted' && pal.colors.length > 0 && (
            <details>
              <summary className={s.muted} style={{ cursor: 'pointer' }}>See the palette I sent</summary>
              <div style={{ marginTop: 8 }}><PaletteView colors={pal.colors} /></div>
            </details>
          )}
        </>
      )}

      {done && <p style={{ margin: 0, fontSize: 15, fontWeight: 700 }}>{done}</p>}
      {!done && pal.status === 'approved' && <p className={s.muted} style={{ margin: 0 }}>You approved this palette. Want a change? Tap ? in the corner and tell me.</p>}
      {!done && pal.status === 'accepted' && <p className={s.muted} style={{ margin: 0 }}>These are your colors. Want a change? Tap ? in the corner and tell me.</p>}
      {!done && pal.status === 'submitted' && mode === 'view' && <p className={s.muted} style={{ margin: 0 }}>I have your palette and I’ll get back to you. You can still change it below.</p>}
      {!done && pal.status === 'declined' && mode === 'view' && (
        <p className={s.muted} style={{ margin: 0, whiteSpace: 'pre-wrap' }}>
          You told me: “{pal.decline_reason}”. I’m working on a new version. Want to show me what you have in mind? Make your own below.
        </p>
      )}

      {/* Approve, decline or make their own. */}
      {canAnswer && mode === 'view' && (
        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
          {pal.status === 'open' && pal.colors.length > 0 && (
            <>
              <button type="button" className={`${s.btn} ${s.btnPrimary}`} onClick={() => { setMode('approve'); setDone(''); }}>Approve</button>
              <button type="button" className={s.btn} onClick={() => startEdit('mine')}>Change some colors</button>
              <button type="button" className={s.btn} onClick={() => startEdit('blank')}>Make my own</button>
              <button type="button" className={s.btn} onClick={() => { setMode('decline'); setDone(''); }}>Not for me</button>
            </>
          )}
          {pal.status === 'declined' && (
            <>
              <button type="button" className={`${s.btn} ${s.btnDark}`} onClick={() => startEdit('mine')}>Start from your palette</button>
              <button type="button" className={s.btn} onClick={() => startEdit('blank')}>Start from scratch</button>
            </>
          )}
          {pal.status === 'submitted' && (
            <button type="button" className={s.btn} onClick={() => startEdit('theirs')}>Change my palette</button>
          )}
          {pal.status === 'open' && pal.colors.length === 0 && (
            <button type="button" className={`${s.btn} ${s.btnPrimary}`} onClick={() => startEdit(pal.client_colors.length ? 'theirs' : 'blank')}>Pick your colors</button>
          )}
        </div>
      )}

      {mode === 'approve' && (
        <div className={s.q} style={{ display: 'grid', gap: 10 }}>
          <p className={s.prompt} style={{ margin: 0 }}>Approve this palette?</p>
          <p className={s.muted} style={{ margin: 0 }}>I’ll use these colors for your project.</p>
          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
            <button type="button" className={`${s.btn} ${s.btnPrimary}`} disabled={busy} onClick={() => send({ action: 'approve' }, 'Approved color palette', 'Approved! Thank you. I’ll get to work with these colors.')}>
              {busy ? 'Sending…' : 'Yes, Approve It'}
            </button>
            <button type="button" className={s.btn} onClick={() => setMode('view')}>Back</button>
          </div>
        </div>
      )}

      {mode === 'decline' && (
        <div className={s.q} style={{ display: 'grid', gap: 10 }}>
          <label htmlFor={`why-${pal.id}`} className={s.prompt} style={{ margin: 0 }}>What isn’t working for you?</label>
          <p className={s.help} style={{ margin: 0 }}>Too bright, too dark, a color you don’t like, not “you”? Anything helps me get it right.</p>
          <textarea id={`why-${pal.id}`} className={`${s.input} ${s.textarea}`} style={{ minHeight: 90 }} value={reason} maxLength={2000} onChange={(e) => setReason(e.target.value)} />
          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
            <button type="button" className={`${s.btn} ${s.btnDark}`} disabled={busy || !reason.trim()}
              onClick={() => send({ action: 'decline', reason: reason.trim() }, 'Declined color palette', 'Thanks for telling me. I’ll rework it and send you a new version.')}>
              {busy ? 'Sending…' : 'Send'}
            </button>
            <button type="button" className={s.btn} onClick={() => startEdit('mine')}>Show me instead: make my own</button>
            <button type="button" className={s.btn} onClick={() => setMode('view')}>Back</button>
          </div>
        </div>
      )}

      {mode === 'edit' && (
        <div style={{ display: 'grid', gap: 14 }}>
          <div>
            <p className={s.prompt} style={{ margin: '0 0 4px' }}>{pal.colors.length ? 'Your version' : 'Your colors'}</p>
            <p className={s.help} style={{ margin: 0 }}>
              Tap a color to change it, or “Add a color” for a new one. Pick it, or type a hex code if you have one. Under it are ideas that go with it.
            </p>
          </div>
          {pal.colors.length > 0 && (
            <div className={s.choices} style={{ marginTop: 0 }}>
              <button type="button" className={s.choice} onClick={() => setColors(pal.colors)}>Start from my palette again</button>
              <button type="button" className={s.choice} onClick={() => setColors([])}>Clear and start from scratch</button>
            </div>
          )}
          <PaletteEditor idPrefix={`pal-${pal.id}`} value={colors} onChange={setColors} />
          <label className={s.prompt} htmlFor={`note-${pal.id}`} style={{ margin: 0 }}>Anything I should know? (optional)</label>
          <textarea id={`note-${pal.id}`} className={`${s.input} ${s.textarea}`} style={{ minHeight: 80 }} value={note} maxLength={2000} onChange={(e) => setNote(e.target.value)}
            placeholder="e.g. The orange is our main color. The green is for sale signs." />
          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
            <button type="button" className={`${s.btn} ${s.btnPrimary}`} disabled={busy || !colors.length}
              onClick={() => send({ action: 'submit', colors, note: note.trim() || null }, 'Sent color palette', 'Sent! Thank you. I’ll take a look and get back to you.')}>
              {busy ? 'Sending…' : 'Send My Palette'}
            </button>
            {!(isRequest && pal.status === 'open') && <button type="button" className={s.btn} onClick={() => setMode('view')}>Cancel</button>}
            <span className={s.muted}>Your colors are kept on this device until you send them.</span>
          </div>
        </div>
      )}

      {err && <p className={s.err}>{err}</p>}
    </section>
  );
}
