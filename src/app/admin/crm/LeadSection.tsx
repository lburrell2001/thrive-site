'use client';

// The contact panel's lead card: where they are on the board, what they came
// in with, "Mark Check Sent", "Log Contact" and notes.

import { useState } from 'react';
import p from '../proposals/proposals.module.css';
import { formatDate } from '../proposals/adminApi';
import s from './crm.module.css';
import l from './pipeline/pipeline.module.css';
import { logContact, markCheckSent, saveNotes, setLeadStage } from './pipeline/actions';
import { runAction } from './runAction';
import { timeAgo } from './shared';
import { formatPhone } from '@/lib/phone';
import { LEAD_LABEL, LEAD_STAGES, MAGNET_LABEL, leadSource, leadStageOf, type LeadStage } from '@/lib/leadStages';
import { COLOR_CHECK, WEBSITE_CHECK } from '@/lib/websiteCheck';
import type { CrmContactDetail } from '@/types/crm';

export function LeadSection({ detail, focusDealId, onChange, notify }: {
  detail: CrmContactDetail;
  focusDealId: string | null;
  onChange: () => Promise<void>;
  notify: (message: string, tone?: 'ok' | 'error') => void;
}) {
  const { contact: c, deals, lead } = detail;
  const deal = deals.find((d) => d.id === focusDealId) ?? deals.find((d) => ['lead', 'contacted', 'proposal'].includes(d.stage)) ?? deals[0];
  const [notes, setNotes] = useState(c.notes ?? '');
  const [busy, setBusy] = useState(false);
  if (!deal) return null;
  const checkAsk = detail.inquiries.find((i) => i.project_type === WEBSITE_CHECK || i.project_type === COLOR_CHECK);

  async function run(work: () => Promise<unknown>, done: string) {
    setBusy(true);
    try {
      await work();
      await onChange();
      notify(done);
    } catch (e) {
      notify(e instanceof Error ? e.message : 'Could not save', 'error');
    }
    setBusy(false);
  }

  function move(to: LeadStage) {
    if (to === 'no' && c.portal_client_id && !window.confirm('Move to No? Its project in their portal is archived and any recurring invoices for it stop.')) return;
    void run(() => runAction(setLeadStage, deal.id, to), `Moved to ${LEAD_LABEL[to]}.`);
  }

  const facts: [string, string | null | undefined][] = [
    ['Business', c.company],
    ['Name', c.name],
    ['Email', c.email],
    ['Phone', c.phone && formatPhone(c.phone)],
    ['Website', c.website],
    ['Instagram', c.instagram && `@${c.instagram}`],
    ['Source', leadSource({ deal: deal.source, contact: c.source, heard: lead?.heard, site: lead?.site })],
    ['Came in', formatDate(deal.created_at)],
    ['Free check', lead?.magnet && MAGNET_LABEL[lead.magnet]],
    ['They said', checkAsk?.message],
    ['Check sent', deal.check_sent_at && formatDate(deal.check_sent_at)],
    ['Last contact', lead?.last_contact_at ? timeAgo(lead.last_contact_at) : 'Not yet'],
    ['Recommended', deal.recommended_package],
  ];

  return (
    <section className={s.section}>
      <div className={s.sectionHead}><h3 className={s.sectionTitle}>Lead</h3></div>
      <div className={l.row}>
        <select className={`${p.select} ${l.select}`} value={leadStageOf(deal)} disabled={busy} onChange={(e) => move(e.target.value as LeadStage)} aria-label="Pipeline stage">
          {LEAD_STAGES.map((x) => <option key={x} value={x}>{LEAD_LABEL[x]}</option>)}
        </select>
        {!deal.check_sent_at && <button type="button" className={`${p.btn} ${p.btnSmall}`} disabled={busy} onClick={() => run(() => runAction(markCheckSent, deal.id), 'Check marked as sent.')}>Mark Check Sent</button>}
        <button type="button" className={`${p.btn} ${p.btnSmall}`} disabled={busy} onClick={() => run(() => runAction(logContact, c.id), 'Contact logged.')}>Log Contact</button>
      </div>
      <dl className={l.facts}>
        {facts.filter(([, v]) => v).map(([k, v]) => <div key={k} style={{ display: 'contents' }}><dt>{k}</dt><dd>{v}</dd></div>)}
      </dl>
      <label>
        <span className={s.miniLabel}>Notes</span>
        <textarea className={`${p.input} ${l.notes}`} rows={4} maxLength={10000} value={notes} onChange={(e) => setNotes(e.target.value)} />
      </label>
      {notes.trim() !== (c.notes ?? '') && <button type="button" className={`${p.btn} ${p.btnSmall} ${p.btnPrimary}`} disabled={busy} onClick={() => run(() => runAction(saveNotes, c.id, notes), 'Notes saved.')}>Save Notes</button>}
    </section>
  );
}
