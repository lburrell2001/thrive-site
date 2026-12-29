'use client';

// Campaigns: every piece of marketing that went out — postcards, flyers,
// newsletters, outreach emails — and the ads running on Google, who it reached
// and what came of it, side by side, so it's clear what's worth doing again.
// The period only applies to ads; print and email count from their send.

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import p from '../../proposals/proposals.module.css';
import w from '../workspace.module.css';
import { AD_RANGES, STALE_SYNC_HOURS, type AdReport } from '@/lib/adCampaigns';
import { formatWhen } from '@/lib/scheduleTime';
import { apiGet, formatDate, formatMoneyCents } from '../../proposals/adminApi';
import { useCrm } from '../CrmContext';
import { PIECE_LABEL, pct } from './shared';
import { NewPrintCampaign } from './NewPrintCampaign';
import type { CampaignRow } from '@/lib/marketing';

const urlParam = (key: string) => (typeof window === 'undefined' ? null : new URLSearchParams(window.location.search).get(key));

type Filter = 'all' | 'print' | 'email' | 'ads';

const COLUMNS = { gridTemplateColumns: 'minmax(220px,1.6fr) repeat(5, minmax(78px, .6fr)) minmax(90px,.7fr)', minWidth: 760 };

export default function CampaignsPage() {
  const router = useRouter();
  const { version, notify } = useCrm();
  const [rows, setRows] = useState<CampaignRow[] | null>(null);
  const [filter, setFilter] = useState<Filter>('all');
  const [days, setDays] = useState<number>(30);
  const [ads, setAds] = useState<AdReport | null>(null);
  const [adsFailed, setAdsFailed] = useState(false);
  const [creating, setCreating] = useState(() => urlParam('new') === '1');

  useEffect(() => {
    let cancelled = false;
    apiGet<CampaignRow[]>('/api/campaigns')
      .then((r) => { if (!cancelled) setRows(r); })
      .catch((e) => { if (!cancelled) { notify(e instanceof Error ? e.message : 'Could not load campaigns', 'error'); setRows([]); } });
    return () => { cancelled = true; };
  }, [version, notify]);

  // On its own, so a problem with ads never hides print and email.
  useEffect(() => {
    let cancelled = false;
    apiGet<AdReport>(`/api/ads/report?days=${days}`)
      .then((r) => { if (!cancelled) { setAds(r); setAdsFailed(false); } })
      .catch((e) => { if (!cancelled) { setAdsFailed(true); notify(e instanceof Error ? e.message : 'Could not load ads', 'error'); } });
    return () => { cancelled = true; };
  }, [version, notify, days]);

  const showAds = filter === 'all' || filter === 'ads';
  const adRows = showAds ? ads?.campaigns ?? [] : [];
  const visible = (rows ?? []).filter((r) => filter === 'all' || (filter === 'print' ? r.kind === 'print' : filter === 'email' && r.kind !== 'print'));

  const totals = useMemo(() => {
    const all = rows ?? [];
    const print = all.filter((r) => r.kind === 'print');
    const email = all.filter((r) => r.kind !== 'print');
    const sum = (list: CampaignRow[], k: 'leads' | 'won_cents' | 'reached') => list.reduce((s, r) => s + r.stats[k], 0);
    const spend = print.reduce((s, r) => s + (r.cost_cents ?? 0), 0);
    const printLeads = sum(print, 'leads') + print.reduce((s, r) => s + (r.stats.inquiries ?? 0), 0);
    return {
      spend,
      printLeads,
      emailLeads: sum(email, 'leads'),
      won: sum(all, 'won_cents'),
      cpl: printLeads ? spend / printLeads : null,
    };
  }, [rows]);

  const adTotals = useMemo(() => {
    const list = ads?.campaigns ?? [];
    const spend = list.reduce((s, r) => s + r.cost_cents, 0);
    const leads = list.reduce((s, r) => s + r.leads, 0);
    return { spend, leads, won: list.reduce((s, r) => s + r.won_cents, 0), cpl: leads && spend ? spend / leads : null };
  }, [ads]);
  const period = AD_RANGES.find((r) => r.days === ads?.days)?.label ?? '';

  return (
    <div className={w.page}>
      <div className={w.head}>
        <div>
          <h1 className={w.title}>Campaigns</h1>
          <p className={w.sub}>
            Everything you’ve sent — print and email — and your Google ads, with who it reached and what came of it. Replies, leads and wins within {60} days of a send count towards it; ads count what happened in the period you pick.
          </p>
        </div>
        <div className={w.headActions}>
          <Link href="/admin/crm/emails" className={p.btn}>Write an email</Link>
          <button type="button" className={`${p.btn} ${p.btnPrimary}`} onClick={() => setCreating(true)}>Log a print campaign</button>
        </div>
      </div>

      {rows && (
        <div className={w.statRow} style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(max(150px, 30%), 1fr))' }}>
          <div className={w.stat}><p className={w.statLabel}>Print spend</p><p className={w.statValue}>{formatMoneyCents(totals.spend)}</p></div>
          <div className={w.stat}><p className={w.statLabel}>Leads from print</p><p className={w.statValue}>{totals.printLeads}</p><p className={w.statNote}>{totals.cpl !== null ? `${formatMoneyCents(Math.round(totals.cpl))} per lead` : 'incl. QR inquiries'}</p></div>
          <div className={w.stat}><p className={w.statLabel}>Leads from email</p><p className={w.statValue}>{totals.emailLeads}</p></div>
          <div className={w.stat}><p className={w.statLabel}>Won from campaigns</p><p className={w.statValue}>{formatMoneyCents(totals.won + adTotals.won)}</p></div>
          <div className={w.stat}><p className={w.statLabel}>Ad spend</p><p className={w.statValue}>{ads ? formatMoneyCents(adTotals.spend) : '—'}</p><p className={w.statNote}>{ads && `last ${period}`}</p></div>
          <div className={w.stat}><p className={w.statLabel}>Leads from ads</p><p className={w.statValue}>{ads ? adTotals.leads : '—'}</p><p className={w.statNote}>{ads && (adTotals.cpl !== null ? `${formatMoneyCents(Math.round(adTotals.cpl))} per lead` : `last ${period}`)}</p></div>
        </div>
      )}

      <div className={w.toolbar}>
        <div className={w.chips} role="group" aria-label="Filter">
          {([['all', 'All'], ['print', 'Print'], ['email', 'Email'], ['ads', 'Paid ads']] as const).map(([v, label]) => (
            <button key={v} type="button" className={`${w.chip} ${filter === v ? w.chipOn : ''}`} aria-pressed={filter === v} onClick={() => setFilter(v)}>{label}</button>
          ))}
        </div>
        {showAds && (
          <div className={w.chips} role="group" aria-label="Period for ads" style={{ marginLeft: 'auto', alignItems: 'center' }}>
            <span className={w.muted} style={{ fontSize: 12.5 }}>Ads over the last</span>
            {AD_RANGES.map((r) => (
              <button key={r.days} type="button" className={`${w.chip} ${days === r.days ? w.chipOn : ''}`} aria-pressed={days === r.days} onClick={() => setDays(r.days)}>{r.label}</button>
            ))}
          </div>
        )}
      </div>

      {showAds && ads && <AdSyncNote ads={ads} />}

      <div className={w.table} style={{ overflowX: 'auto' }}>
        <div className={`${w.row} ${w.rowHead}`} style={COLUMNS}>
          <span>Campaign</span><span>Reached</span><span>Responded</span><span>Leads</span><span>Won</span><span>Cost</span><span>Cost / lead</span>
        </div>
        {adRows.map((r) => (
          <div key={`ads:${r.slug}`} className={w.row} style={{ ...COLUMNS, opacity: ads?.days === days ? 1 : 0.5 }}>
            <span className={w.whoText}>
              <span className={w.truncate} style={{ display: 'block', fontWeight: 600 }}>{r.name}</span>
              <span className={w.muted} style={{ display: 'flex', gap: 6, alignItems: 'center', fontSize: 12.5, marginTop: 2 }}>
                <span className={`${w.pill} ${w.pillLead}`}>Google Ads</span>
                Last {period}
              </span>
            </span>
            <span>
              {r.clicks}
              <span className={w.muted} style={{ display: 'block', fontSize: 12 }} title="Visits the site recorded with this campaign’s tag. Lower than Google’s clicks: bots and people who decline cookies aren’t counted.">{r.visits} visit{r.visits === 1 ? '' : 's'}</span>
            </span>
            <span className={w.nowrap}>{r.responded} <span className={w.muted}>{pct(r.responded, r.clicks)}</span></span>
            <span className={w.nowrap} style={{ fontWeight: r.leads ? 700 : undefined }}>{r.leads}</span>
            <span className={w.nowrap}>{r.won ? formatMoneyCents(r.won_cents) : '—'}</span>
            <span className={`${w.nowrap} ${w.muted}`}>{ads?.last_synced ? formatMoneyCents(r.cost_cents) : '—'}</span>
            <span className={w.nowrap}>{r.cost_cents && r.leads ? formatMoneyCents(Math.round(r.cost_cents / r.leads)) : '—'}</span>
          </div>
        ))}
        {rows === null && filter !== 'ads' && <p className={w.empty}>Loading…</p>}
        {filter === 'ads' && !ads && <p className={w.empty}>{adsFailed ? 'Ads couldn’t be loaded. Refresh to try again.' : 'Loading…'}</p>}
        {rows && visible.length === 0 && filter !== 'ads' && adRows.length === 0 && (
          <p className={w.empty}>{filter === 'print' || !rows.length ? 'No print campaigns yet. Log your first postcard or flyer — each one gets a QR code that tracks itself.' : 'Nothing here yet.'}</p>
        )}
        {visible.map((r) => {
          const leads = r.stats.leads + (r.kind === 'print' ? r.stats.inquiries ?? 0 : 0);
          return (
            <Link key={`${r.kind}:${r.id}`} href={r.href} className={`${w.row} ${w.rowClick}`} style={{ ...COLUMNS, color: 'inherit', textDecoration: 'none' }}>
              <span className={w.whoText}>
                <span className={w.truncate} style={{ display: 'block', fontWeight: 600 }}>{r.name}</span>
                <span className={w.muted} style={{ display: 'flex', gap: 6, alignItems: 'center', fontSize: 12.5, marginTop: 2 }}>
                  <span className={`${w.pill} ${r.kind === 'print' ? w.pillProspect : w.pillBlue}`}>{PIECE_LABEL[r.piece] ?? r.piece}</span>
                  {r.sent_on ? formatDate(r.sent_on) : r.kind === 'print' ? 'Not sent yet' : ''}
                  {r.kind === 'print' && r.stats.scans ? ` · ${r.stats.scans} scan${r.stats.scans === 1 ? '' : 's'}` : ''}
                </span>
              </span>
              <span className={w.nowrap}>{r.stats.reached}</span>
              <span className={w.nowrap}>{r.stats.responded} <span className={w.muted}>{pct(r.stats.responded, r.stats.reached)}</span></span>
              <span className={w.nowrap} style={{ fontWeight: leads ? 700 : undefined }}>{leads}</span>
              <span className={w.nowrap}>{r.stats.won ? formatMoneyCents(r.stats.won_cents) : '—'}</span>
              <span className={`${w.nowrap} ${w.muted}`}>{r.cost_cents != null ? formatMoneyCents(r.cost_cents) : r.kind === 'print' ? '—' : 'free'}</span>
              <span className={w.nowrap}>{r.cost_cents && leads ? formatMoneyCents(Math.round(r.cost_cents / leads)) : '—'}</span>
            </Link>
          );
        })}
      </div>

      {creating && (
        <NewPrintCampaign
          onClose={() => { setCreating(false); window.history.replaceState(null, '', '/admin/crm/campaigns'); }}
          onCreated={(id) => router.push(`/admin/crm/campaigns/${id}`)}
          notify={notify}
        />
      )}
    </div>
  );
}

/** When Google last sent spend, and a warning when it's stopped. */
function AdSyncNote({ ads }: { ads: AdReport }) {
  const { visits, inquiries } = ads.unmatched;
  const warning = !ads.ready
    ? 'Ad spend can’t be saved yet: migration 099 needs to be run in Supabase.'
    : ads.stale
      ? `No ad spend has come in for over ${STALE_SYNC_HOURS} hours, so costs and clicks are out of date. Check the script in Google Ads → Tools → Bulk actions → Scripts.`
      : null;
  return (
    <div style={{ margin: '0 4px 12px', fontSize: 12.5 }}>
      {warning && <p role="status" className={p.card} style={{ color: '#141414', borderColor: '#fd6100', borderWidth: 2, margin: '0 0 8px', fontSize: 13.5 }}>{warning}</p>}
      <p className={w.muted} style={{ margin: 0 }}>
        {ads.last_synced ? `Last synced: ${formatWhen(ads.last_synced)}` : 'Not synced yet: spend and clicks show once the Google Ads script has run.'}
        {visits + inquiries > 0 && ` · Not matched to a campaign: ${visits} ad visit${visits === 1 ? '' : 's'}${inquiries ? ` and ${inquiries} inquir${inquiries === 1 ? 'y' : 'ies'}` : ''}, with no tag or one that isn’t listed`}
      </p>
    </div>
  );
}
