'use client';

// "Move to monthly" (105): a care plan or retainer for a client, sent for their
// OK or started because they already agreed. Everything else (deal, monthly
// project, recurring invoice, finishing the website) is set up by the site.

import { useEffect, useMemo, useState } from 'react';
import p from '../proposals/proposals.module.css';
import s from '../crm/crm.module.css';
import { apiGet, apiSend } from '../proposals/adminApi';
import { onPlatform, onThisPlatform } from '@/lib/carePlans';
import { discounted, firstOfNextMonth, hoursIn, planKind, planName, startFrom, tomorrow, type PlanOptions } from '@/lib/monthlyPlan';
import { longDay, usd } from '@/lib/autopay';

const cents = (text: string) => { const n = Number(text.replace(/[$,\s]/g, '')); return text.trim() && Number.isFinite(n) ? Math.round(n * 100) : null; };
const dollars = (c: number) => (c % 100 ? (c / 100).toFixed(2) : String(c / 100));

export function MonthlyDialog({ contactId, clientId, projectId, onClose, onDone }: {
  contactId?: string | null; clientId?: string | null; projectId?: string | null; onClose: () => void; onDone: (message: string, tone?: 'ok' | 'error') => void;
}) {
  const [o, setO] = useState<PlanOptions | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    let off = false;
    const q = new URLSearchParams({ ...(contactId ? { contact: contactId } : clientId ? { client: clientId } : {}), ...(projectId ? { project: projectId } : {}) });
    apiGet<PlanOptions>(`/api/admin/monthly?${q}`).then((d) => { if (!off) setO(d); }).catch((e) => { if (!off) setError(e instanceof Error ? e.message : 'Could not load'); });
    return () => { off = true; };
  }, [contactId, clientId, projectId]);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape' && !busy) { e.stopPropagation(); onClose(); } };
    window.addEventListener('keydown', key, true);
    return () => window.removeEventListener('keydown', key, true);
  }, [busy, onClose]);

  return (
    <>
      <div className={s.backdrop} onClick={() => { if (!busy) onClose(); }} style={{ zIndex: 60 }} />
      <div className={s.modal} style={{ zIndex: 61, width: 'min(620px, calc(100vw - 32px))' }} role="dialog" aria-modal="true" aria-labelledby="monthly-title">
        <h2 id="monthly-title" className={s.modalTitle}>Move {o ? o.contact.name : 'them'} to monthly</h2>
        {!o ? <p className={error ? s.error : s.eventMeta}>{error || 'Loading…'}</p>
          : !o.ready ? <p className={s.error}>Run migration 105 in Supabase to move clients to monthly.</p>
          : o.current ? <p className={s.eventMeta}>{o.current.state === 'offered' ? `${o.current.name} is already waiting on their OK.` : o.current.state === 'approved' ? `They said yes to ${o.current.name}. Finish setting it up from Home or their profile.` : `They’re already on ${o.current.name}, ${usd(o.current.monthly_cents)} a month. End it from their profile to start a different plan.`}</p>
          : <PlanForm o={o} projectId={projectId ?? null} busy={busy} setBusy={setBusy} onClose={onClose} onDone={onDone} />}
        {(!o || !o.ready || o.current) && <div className={s.modalActions}><button type="button" className={p.btn} onClick={onClose}>Close</button></div>}
      </div>
    </>
  );
}

function PlanForm({ o, projectId, busy, setBusy, onClose, onDone }: {
  o: PlanOptions; projectId: string | null; busy: boolean; setBusy: (b: boolean) => void; onClose: () => void; onDone: (message: string, tone?: 'ok' | 'error') => void;
}) {
  const [type, setType] = useState(o.website_type);
  const [platform, setPlatform] = useState(o.platform);
  const plans = useMemo(() => o.plans.filter((x) => (x.type === null || x.type === type) && (type === 'code' || !platform || onThisPlatform(x.description, platform))), [o.plans, type, platform]);
  const fits = (id: string | null | undefined) => plans.find((x) => x.id === id) ?? null;
  const [planId, setPlanId] = useState<string | null>(o.agreed?.plan_id ?? null);
  const [custom, setCustom] = useState(!!o.agreed && !o.agreed.plan_id);
  const plan = custom ? null : fits(planId) ?? plans.find((x) => x.name.replace(/\s*[–-]\s*(hosted|built from code)$/i, '') === (o.plans.find((y) => y.id === planId)?.name ?? '').replace(/\s*[–-]\s*(hosted|built from code)$/i, '')) ?? plans[0] ?? null;
  const agreedPlan = !!o.agreed && (custom || plan?.id === o.agreed.plan_id);

  // Typed over the plan's own; cleared when another plan is picked.
  const [name, setName] = useState<string | null>(null);
  const [price, setPrice] = useState<string | null>(null);
  const [included, setIncluded] = useState<string | null>(null);
  const [hours, setHours] = useState<string | null>(null);
  const [discount, setDiscount] = useState(o.contact.nonprofit);
  const pick = (id: string | null) => { setCustom(id === null); setPlanId(id); setName(null); setPrice(null); setIncluded(null); setHours(null); };

  const list = plan?.price_cents ?? 0;
  const off = !agreedPlan && plan && discount ? o.nonprofit_percent : 0;
  const auto = agreedPlan ? o.agreed!.monthly_cents : off ? discounted(list, off) : list;
  const monthly = price === null ? auto || null : cents(price);
  const planTitle = name ?? (plan ? planName(plan.name) : o.agreed?.name ? planName(o.agreed.name) : '');
  const text = included ?? (agreedPlan && o.agreed!.description ? o.agreed!.description : plan ? (type === 'hosted' && platform ? onPlatform(plan.description, platform) : plan.description) : '');
  const kind = plan?.kind ?? planKind(planTitle);
  const hoursText = hours ?? String(plan?.hours ?? hoursIn(text) ?? '');

  const [source, setSource] = useState<string | null>(projectId ?? o.projects[0]?.id ?? null);
  const src = o.projects.find((x) => x.id === source) ?? null;
  const [finish, setFinish] = useState(true);
  const [starts, setStarts] = useState(firstOfNextMonth);
  const [minimum, setMinimum] = useState('');
  const [note, setNote] = useState('');
  const [how, setHow] = useState<'send' | 'start'>(o.agreed || !o.contact.email ? 'start' : 'send');
  const [tell, setTell] = useState<'autopay' | 'confirm' | 'none'>(o.contact.email ? 'autopay' : 'none');
  const [error, setError] = useState('');

  const months = minimum.trim() ? Number(minimum) : null;
  const perMonth = hoursText.trim() ? Number(hoursText) : null;
  const start = startFrom(starts || tomorrow());

  async function go() {
    if (!planTitle.trim()) return setError('Name the plan.');
    if (!text.trim()) return setError('Say what’s included.');
    if (!monthly || monthly < 100) return setError('Type the monthly price.');
    if (months !== null && (!Number.isInteger(months) || months < 1 || months > 60)) return setError('Minimum months: a whole number from 1 to 60.');
    if (perMonth !== null && !(perMonth > 0 && perMonth <= 300)) return setError('Hours a month: a number, like 5.');
    setBusy(true); setError('');
    try {
      const listed = off > 0 && monthly === auto && monthly < list;
      const r = await apiSend<{ to?: string; warning?: string | null }>('/api/admin/monthly', 'POST', {
        action: how, ...(how === 'start' ? { tell } : {}),
        plan: {
          contact_id: o.contact.id, source_project_id: source, finish_source: finish, name: planTitle.trim(), description: text.trim(), monthly_cents: monthly,
          regular_cents: listed ? list : null, discount_percent: listed ? off : null, hours_per_month: perMonth, starts_on: start, minimum_months: months, note: note.trim() || null,
        },
      });
      onDone(how === 'send' ? `Sent to ${r.to}. It starts once they approve.` : r.warning ?? `${planTitle} is set up from ${longDay(start)}.`, r.warning ? 'error' : 'ok');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'That didn’t work. Please try again.');
      setBusy(false);
    }
  }

  const chip = (on: boolean, label: string, click: () => void, key = label) => <button key={key} type="button" className={`${p.filterChip} ${on ? p.filterChipOn : ''}`} aria-pressed={on} onClick={click}>{label}</button>;
  return (
    <div style={{ display: 'grid', gap: 16 }}>
      {o.agreed && <p className={s.eventMeta} style={{ margin: 0 }}>They accepted {planName(o.agreed.name)} at {usd(o.agreed.monthly_cents)} a month on {o.agreed.estimate_number}, so it’s filled in.</p>}
      <div>
        <span className={s.miniLabel}>Website</span>
        <div className={s.kindPicker} style={{ margin: 0 }}>
          {chip(type === 'code', 'Built from code', () => { setType('code'); setPrice(null); setIncluded(null); })}
          {chip(type === 'hosted', 'Hosted', () => { setType('hosted'); setPrice(null); setIncluded(null); })}
          {type === 'hosted' && <select className={p.select} style={{ width: 'auto' }} value={platform} aria-label="Platform" onChange={(e) => { setPlatform(e.target.value); setIncluded(null); }}>
            <option value="">Which platform?</option>{['Wix', 'Squarespace', 'Shopify'].map((x) => <option key={x}>{x}</option>)}
            {platform && !['Wix', 'Squarespace', 'Shopify'].includes(platform) && <option>{platform}</option>}
          </select>}
        </div>
      </div>
      <div>
        <span className={s.miniLabel}>Plan</span>
        <div className={s.kindPicker} style={{ margin: 0 }}>
          {plans.map((x) => chip(!custom && plan?.id === x.id, `${planName(x.name)} · ${usd(x.price_cents)}`, () => pick(x.id), x.id))}
          {chip(custom, 'Something else', () => pick(null))}
        </div>
      </div>
      {custom && <label><span className={s.miniLabel}>Plan name (they see this)</span><input className={p.input} value={planTitle} maxLength={200} onChange={(e) => setName(e.target.value)} placeholder="Care plan" /></label>}
      <label><span className={s.miniLabel}>What’s included (they see this)</span>
        <textarea className={p.textarea} style={{ minHeight: 76 }} value={text} maxLength={2000} onChange={(e) => setIncluded(e.target.value)} /></label>
      <div className={s.formGrid}>
        <label><span className={s.miniLabel}>Price a month</span><input className={p.input} inputMode="decimal" value={price ?? (auto ? dollars(auto) : '')} onChange={(e) => setPrice(e.target.value)} /></label>
        <label><span className={s.miniLabel}>Hours included (blank for none)</span><input className={p.input} inputMode="decimal" value={hoursText} onChange={(e) => setHours(e.target.value)} /></label>
        <label><span className={s.miniLabel}>Starts (first invoice)</span><input className={p.input} type="date" min={tomorrow()} value={starts} onChange={(e) => setStarts(e.target.value)} /></label>
        <label><span className={s.miniLabel}>Minimum months (blank for none)</span><input className={p.input} inputMode="numeric" value={minimum} onChange={(e) => setMinimum(e.target.value)} placeholder="Month to month" /></label>
      </div>
      {!agreedPlan && plan && o.contact.nonprofit && (
        <label style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: 14 }}><input type="checkbox" checked={discount} onChange={(e) => { setDiscount(e.target.checked); setPrice(null); }} />
          Nonprofit discount, {o.nonprofit_percent}% off {usd(list)}</label>
      )}
      {o.projects.length > 0 && (
        <div style={{ display: 'grid', gap: 8 }}>
          <label><span className={s.miniLabel}>Website it looks after</span>
            <select className={p.select} value={source ?? ''} onChange={(e) => setSource(e.target.value || null)}>
              {o.projects.map((x) => <option key={x.id} value={x.id}>{x.name}{x.done ? ' (finished)' : ''}</option>)}<option value="">None of these</option>
            </select></label>
          {src && !src.done && <label style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: 14 }}><input type="checkbox" checked={finish} onChange={(e) => setFinish(e.target.checked)} />
            Mark {src.name} finished {how === 'send' ? 'when they approve' : 'now'}. Its history stays</label>}
        </div>
      )}
      <div>
        <span className={s.miniLabel}>How it starts</span>
        <div className={s.kindPicker} style={{ margin: '0 0 8px' }}>
          {chip(how === 'send', 'Send it for their OK', () => setHow('send'))}
          {chip(how === 'start', 'They already agreed', () => setHow('start'))}
        </div>
        {how === 'send' ? (o.contact.email ? <>
          <p className={s.eventMeta} style={{ margin: '0 0 8px' }}>Emails {o.contact.email} the plan. They approve it, then add a card or choose to pay each invoice. Nothing starts until then.</p>
          <textarea className={p.textarea} style={{ minHeight: 60 }} value={note} maxLength={2000} onChange={(e) => setNote(e.target.value)} placeholder="Add a note (optional)" aria-label="Note to them" />
        </> : <p className={s.error}>Add their email under Details first.</p>)
          : <div style={{ display: 'grid', gap: 6, fontSize: 14 }}>
            {([['autopay', 'Email them to set up automatic payment'], ['confirm', 'Email them that it’s set up; they pay each invoice'], ['none', 'Don’t email them now']] as const).map(([v, label]) => (
              <label key={v} style={{ display: 'flex', gap: 8, alignItems: 'center' }}><input type="radio" name="tell" checked={tell === v} disabled={v !== 'none' && !o.contact.email} onChange={() => setTell(v)} />{label}</label>
            ))}
          </div>}
      </div>
      <p className={s.eventMeta} style={{ margin: 0 }}>
        {how === 'send' ? 'When they approve, the site makes' : 'The site makes'} a {kind === 'retainer' ? '“Website retainer”' : '“Website care”'} project to log the work in, a recurring invoice from {longDay(start)}, and a monthly deal.
        {!o.agreement_signed && ' They haven’t signed a client agreement on the site yet.'}
      </p>
      {error && <p className={s.error} role="alert" style={{ margin: 0 }}>{error}</p>}
      <div className={s.modalActions} style={{ marginTop: 0 }}>
        <button type="button" className={p.btn} disabled={busy} onClick={onClose}>Cancel</button>
        <button type="button" className={`${p.btn} ${p.btnPrimary}`} disabled={busy || (how === 'send' && !o.contact.email)} onClick={() => void go()}>{busy ? 'One moment…' : how === 'send' ? 'Send it for their OK' : 'Start the plan'}</button>
      </div>
    </div>
  );
}
