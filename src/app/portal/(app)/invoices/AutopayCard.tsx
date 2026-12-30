'use client';

// Automatic payments on the Billing page (104): agree and add a card, change
// the card, or turn it off. Nothing shows unless one is offered or on.

import { useEffect, useRef, useState } from 'react';
import { longDay, usd, type AutopayView } from '@/lib/autopay';
import { portalApi } from '@/lib/portalApi';
import { portalTrack } from '@/lib/portalTrack';

const font = `var(--font-inter), 'Inter', sans-serif`;
const pill = (bg: string, ink: string, border = 'none'): React.CSSProperties => ({ fontFamily: font, fontSize: 14, fontWeight: 700, color: ink, background: bg, border, borderRadius: 999, padding: '10px 20px', cursor: 'pointer' });
type Reply = { url?: string; autopay: AutopayView[] };

export default function AutopayCard() {
  const [list, setList] = useState<AutopayView[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [note, setNote] = useState('');
  const [agreed, setAgreed] = useState<Record<string, boolean>>({});
  const [ending, setEnding] = useState<string | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const started = useRef(false);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    const q = new URLSearchParams(window.location.search);
    const setupId = q.get('setup_id');
    (async () => {
      try {
        const r = setupId ? await portalApi<Reply>('/api/portal/autopay', { body: { action: 'finish', session_id: setupId } }) : await portalApi<Reply>('/api/portal/autopay');
        setList(r.autopay);
        if (setupId) { setNote('Your card is saved, and automatic payments are on.'); window.history.replaceState(null, '', '/portal/invoices'); }
        if (q.has('autopay')) requestAnimationFrame(() => box.current?.scrollIntoView({ block: 'start', behavior: 'smooth' }));
      } catch (e) {
        if (!setupId) return;
        setError((e as Error).message);
        const r = await portalApi<Reply>('/api/portal/autopay').catch(() => null);
        if (r) setList(r.autopay);
      }
    })();
  }, []);

  async function run(body: Record<string, unknown>, label: string, done: string) {
    setBusy(true); setError(''); setNote('');
    try {
      const r = await portalApi<Reply>('/api/portal/autopay', { body });
      void portalTrack('action', { label });
      if (r.url) { window.location.href = r.url; return; }
      setList(r.autopay); setNote(done); setEnding(null);
    } catch (e) { setError((e as Error).message); }
    setBusy(false);
  }

  const shown = list.filter((a) => a.status !== 'off' && (a.status === 'active' || a.running));
  if (!shown.length && !error && !note) return null;

  return (
    <div ref={box} style={{ background: '#fff', borderRadius: 16, border: '1px solid #e5e5e5', padding: '20px 24px', fontFamily: font, fontSize: 14, color: '#0a0a0a', display: 'flex', flexDirection: 'column', gap: 16 }}>
      <h2 style={{ fontFamily: `var(--font-bungee), sans-serif`, fontSize: 18, margin: 0 }}>Automatic Payments</h2>
      {note && <p role="status" style={{ margin: 0, fontWeight: 600 }}>{note}</p>}
      {error && <p role="alert" style={{ margin: 0, color: '#e30585', fontWeight: 600 }}>{error}</p>}
      {shown.map((a) => {
        const what = `${usd(a.amount_cents)} ${a.every}`;
        const card = a.card ? `${a.card.brand[0].toUpperCase()}${a.card.brand.slice(1)} ending ${a.card.last4}` : '';
        return (
          <div key={a.id} style={{ borderTop: '1px solid #f2f2f2', paddingTop: 16, display: 'flex', flexDirection: 'column', gap: 12 }}>
            <div>
              <p style={{ margin: 0, fontSize: 16, fontWeight: 700 }}>{what}{a.project_name ? ` · ${a.project_name}` : ''}</p>
              <p style={{ margin: '4px 0 0', color: '#595959' }}>
                {a.status === 'active'
                  ? <>{a.running ? `Next payment ${longDay(a.next_date)}` : 'Paused, so nothing is being charged'} · {card}{a.card?.exp ? `, expires ${a.card.exp}` : ''}</>
                  : a.card ? 'The amount has changed. Please agree to the new one to keep paying automatically.'
                  : 'Add your card once and it’s paid for you. It’s optional: you can keep paying each invoice yourself.'}
              </p>
            </div>
            {a.problem && (
              <p style={{ margin: 0, padding: '10px 14px', border: '1px solid #e30585', borderRadius: 12 }}>
                Your {usd(a.problem.amount_cents)} payment for invoice {a.problem.invoice_number} didn’t go through. Pay it below{a.status === 'active' ? ' or change your card' : ''}.{a.problem.retry_on ? ` Otherwise I’ll try again on ${longDay(a.problem.retry_on)}.` : ''}
              </p>
            )}
            {a.status === 'offered' && (<>
              <label style={{ display: 'flex', gap: 10, alignItems: 'flex-start', lineHeight: 1.5, cursor: 'pointer' }}>
                <input type="checkbox" checked={!!agreed[a.id]} onChange={(e) => setAgreed({ ...agreed, [a.id]: e.target.checked })} style={{ width: 20, height: 20, marginTop: 1, flexShrink: 0, accentColor: '#e30585' }} />
                <span>{a.consent}</span>
              </label>
              <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
                {a.card && <button disabled={busy || !agreed[a.id]} style={{ ...pill('#0a0a0a', '#fff'), opacity: agreed[a.id] ? 1 : 0.4 }}
                  onClick={() => run({ action: 'start', id: a.id, agreed: true, amount_cents: a.amount_cents, use_saved_card: true }, `Agreed to automatic payments: ${what}`, 'Thanks! Automatic payments are on for the new amount.')}>Agree And Use {card}</button>}
                <button disabled={busy || !agreed[a.id]} style={{ ...(a.card ? pill('#fff', '#0a0a0a', '1.5px solid #0a0a0a') : pill('#0a0a0a', '#fff')), opacity: agreed[a.id] ? 1 : 0.4 }}
                  onClick={() => run({ action: 'start', id: a.id, agreed: true, amount_cents: a.amount_cents }, `Agreed to automatic payments: ${what}`, '')}>{busy ? 'One Moment…' : a.card ? 'Agree And Use Another Card' : 'Add My Card'}</button>
                <button disabled={busy} style={pill('#fff', '#0a0a0a', '1.5px solid #d4d4d4')} onClick={() => run({ action: 'off', id: a.id }, 'Said no to automatic payments', 'No problem. You’ll get each invoice by email to pay yourself.')}>No Thanks</button>
              </div>
              <p style={{ margin: 0, fontSize: 13, color: '#595959' }}>You add your card on Stripe’s secure page. I never see the number.</p>
            </>)}
            {a.status === 'active' && (ending === a.id ? (
              <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
                <span style={{ flexBasis: '100%' }}>Turn off automatic payments? Your card is removed, and you’ll pay each invoice yourself.</span>
                <button disabled={busy} style={pill('#0a0a0a', '#fff')} onClick={() => run({ action: 'off', id: a.id }, `Turned off automatic payments: ${what}`, 'Automatic payments are off, and your card has been removed.')}>Turn Off</button>
                <button disabled={busy} style={pill('#fff', '#0a0a0a', '1.5px solid #d4d4d4')} onClick={() => setEnding(null)}>Keep Them On</button>
              </div>
            ) : (
              <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
                {a.running && <button disabled={busy} style={pill('#0a0a0a', '#fff')} onClick={() => run({ action: 'card', id: a.id }, 'Changing the card for automatic payments', '')}>Change Card</button>}
                <button disabled={busy} style={pill('#fff', '#0a0a0a', '1.5px solid #d4d4d4')} onClick={() => setEnding(a.id)}>Turn Off</button>
              </div>
            ))}
          </div>
        );
      })}
    </div>
  );
}
