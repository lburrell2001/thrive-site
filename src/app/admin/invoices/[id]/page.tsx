'use client';

// One invoice's page (2026-12-16): who it's for, its deal, project and
// estimate, what's due now (deposit, balance or payment N of M), every
// reminder sent and the portal's log lines about it, with the same actions as
// everywhere else (mark paid, deposits, remind, recurring, PDF, edit, reopen,
// delete — InvoiceActions from the Client tab's money rows).

import { use, useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import w from '../../crm/workspace.module.css';
import k from '../../projects/work.module.css';
import { apiGet, formatDate } from '../../proposals/adminApi';
import { useCrm } from '../../crm/CrmContext';
import { InvoiceActions, clientApi, type ClientData } from '../../clients/ClientPortal';
import { formatLineMoney, type LineItem } from '@/lib/lineItems';
import { dueNow, remainingCents } from '@/lib/invoiceDeposit';
import { installmentsOf } from '@/lib/paymentPlan';

type Invoice = {
  id: string; client_id: string; invoice_number: string; project_name: string; amount_cents: number; invoice_date: string; due_date: string;
  status: string; line_items?: LineItem[] | null; notes?: string | null; crm_deal_id?: string | null;
  deposit_cents?: number | null; deposit_due_date?: string | null; deposit_paid_at?: string | null; balance_open?: boolean | null;
  installments?: unknown; accepted_at?: string | null; accepted_by?: string | null; declined_at?: string | null; decline_reason?: string | null;
  contract_hold_id?: string | null; paid_at?: string | null; subscription_id?: string | null; created_at: string;
};
type Data = {
  invoice: Invoice;
  client: { id: string; full_name: string; company_name: string } | null;
  contact_id: string | null;
  deal: { id: string; title: string; stage: string; closed_at: string | null } | null;
  project: { id: string; name: string } | null;
  estimate: { id: string; estimate_number: string } | null;
  contract: { id: string; status: string; title: string; sent_at: string; signed_at: string | null } | null;
  reminders: { id: string; created_at: string; email_status: string | null; email_to: string | null; sms_status: string | null; note: string | null; subject: string | null }[];
  activity: { id: string; text: string; created_at: string }[];
};

const STAGE_LABEL: Record<string, string> = { lead: 'New lead', contacted: 'Contacted', proposal: 'Quote sent', won: 'Won', lost: 'Lost' };

export default function InvoicePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const { openContact } = useCrm();
  const [data, setData] = useState<Data | null>(null);
  const [clientData, setClientData] = useState<ClientData | null>(null);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    try {
      const d = await apiGet<Data>(`/api/invoices/${id}`);
      setData(d);
      const r = await clientApi({ action: 'get_client_data', clientId: d.invoice.client_id });
      if (!r.error) setClientData(r.data as ClientData);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not load the invoice');
    }
  }, [id]);
  useEffect(() => { const t = setTimeout(() => { void load(); }, 0); return () => clearTimeout(t); }, [load]);

  if (error) return <div className={w.page}><Link href="/admin/invoices?tab=invoices" className={k.back}>← Invoices</Link><p className={k.error}>{error}</p></div>;
  if (!data) return <div className={w.page}><p className={w.muted}>Loading…</p></div>;

  const { invoice: inv, client, deal, project, estimate, contract } = data;
  const deleted = clientData && !clientData.invoices.some((i) => i.id === inv.id);
  const who = client ? (client.company_name ? `${client.full_name} · ${client.company_name}` : client.full_name) : 'Client';
  const now = dueNow(inv);
  const left = remainingCents(inv);
  const plan = installmentsOf(inv.installments);
  const lines = (inv.line_items ?? []).filter((l) => l.name);
  const history = [
    ...data.reminders.map((r) => ({
      key: `r${r.id}`, at: r.created_at,
      text: `Reminder: ${r.subject || 'about this invoice'}`,
      meta: [r.email_status === 'sent' ? `emailed${r.email_to ? ` to ${r.email_to}` : ''}` : r.email_status ? `email ${r.email_status}` : '', r.sms_status === 'sent' ? 'texted' : ''].filter(Boolean).join(' · '),
    })),
    ...data.activity.map((a) => ({ key: `a${a.id}`, at: a.created_at, text: a.text, meta: 'Portal' })),
    { key: 'made', at: inv.created_at, text: `Invoice ${inv.invoice_number} created`, meta: '' },
  ].sort((a, b) => b.at.localeCompare(a.at));

  const openPerson = (tab: 'client' | null) => data.contact_id && openContact(data.contact_id, null, tab);

  return (
    <div className={w.page}>
      <Link href="/admin/invoices?tab=invoices" className={k.back}>← Invoices</Link>
      <div className={k.top}>
        <h1 className={w.title}>{inv.invoice_number} · {formatLineMoney(inv.amount_cents)}</h1>
        <p className={w.sub}>
          {data.contact_id
            ? <button type="button" className={k.linkBtn} onClick={() => openPerson(null)}>{who}</button>
            : who}
          {project && <>{' · project '}<Link href={`/admin/projects/${project.id}`}>{project.name}</Link></>}
          {!project && inv.project_name ? ` · ${inv.project_name}` : ''}
          {deal && <>
            {' · deal '}
            {data.contact_id ? <button type="button" className={k.linkBtn} onClick={() => openContact(data.contact_id!, deal.id)}>{deal.title}</button> : deal.title}
            {` (${deal.closed_at ? 'closed' : STAGE_LABEL[deal.stage] ?? deal.stage})`}
          </>}
          {estimate && <>{' · from '}<Link href={`/admin/invoices?estimate=${estimate.id}`}>{estimate.estimate_number}</Link></>}
        </p>
      </div>

      {deleted ? (
        <div className={w.empty}>This invoice was deleted. <Link href="/admin/invoices?tab=invoices">Back to invoices</Link></div>
      ) : (
        <>
          <section className={k.card} style={{ marginBottom: 16 }}>
            <div className={k.cardHead}>
              <h2 className={k.cardTitle}>
                {now.kind === 'paid' ? 'Paid in full'
                  : now.kind === 'declined' ? 'Declined by the client'
                  : now.kind === 'held' ? `Deposit paid · ${formatLineMoney(now.cents)} balance not opened yet`
                  : `${formatLineMoney(now.cents)} due now${now.part === 'deposit' ? (plan ? ` · payment 1 of ${plan.length}` : ' · deposit') : now.part === 'installment' ? ` · payment ${(now.index ?? 0) + 1} of ${now.of}` : now.part === 'balance' ? ' · balance' : ''}${now.dueDate ? ` by ${formatDate(now.dueDate)}` : ''}`}
              </h2>
              {now.kind !== 'paid' && left < inv.amount_cents && <span className={k.count}>{formatLineMoney(inv.amount_cents - left)} paid so far</span>}
            </div>
            {contract && contract.status !== 'signed' && (
              <p className={k.prompt}>Pay is locked until they sign <Link href={`/admin/contracts?id=${contract.id}`}>{contract.title}</Link> (sent {formatDate(contract.sent_at)}).</p>
            )}
            {inv.declined_at && <p className={k.prompt}>Declined {formatDate(inv.declined_at)}{inv.decline_reason ? `: “${inv.decline_reason}”` : ''}. Reopen it below to make it payable again.</p>}
            {inv.accepted_at && !inv.declined_at && <p className={w.muted} style={{ margin: '0 0 10px', fontSize: 13 }}>Accepted {formatDate(inv.accepted_at)}{inv.accepted_by ? ` by ${inv.accepted_by}` : ''}.</p>}
            {plan && (
              <ol style={{ margin: '0 0 12px', paddingLeft: 20, fontSize: 13.5, lineHeight: 1.8 }}>
                {plan.map((pmt, i) => {
                  const paid = i === 0 ? !!inv.deposit_paid_at : !!pmt.paid_at;
                  return <li key={i}>{formatLineMoney(pmt.cents)} · due {formatDate(pmt.due_date)} · {paid ? <strong>paid</strong> : 'not paid yet'}</li>;
                })}
              </ol>
            )}
            {!plan && !!inv.deposit_cents && (
              <p className={w.muted} style={{ margin: '0 0 12px', fontSize: 13 }}>
                Deposit {formatLineMoney(inv.deposit_cents)} {inv.deposit_paid_at ? `paid ${formatDate(inv.deposit_paid_at)}` : `due ${formatDate(inv.deposit_due_date || inv.due_date)}`}
                {' · '}balance {formatLineMoney(inv.amount_cents - inv.deposit_cents)} {inv.status === 'paid' ? 'paid' : inv.balance_open === false ? 'waits until you open it' : `due ${formatDate(inv.due_date)}`}
              </p>
            )}
            {clientData
              ? <InvoiceActions clientId={inv.client_id} data={clientData} invoiceId={inv.id} onRefresh={() => void load()} />
              : <p className={w.muted}>Loading…</p>}
          </section>

          <div className={k.grid}>
            <section className={k.card}>
              <div className={k.cardHead}>
                <h2 className={k.cardTitle}>What it’s for</h2>
                <span className={k.count}>Issued {formatDate(inv.invoice_date)}</span>
              </div>
              {lines.length === 0 ? <p className={w.muted}>{inv.project_name || 'One amount'}, no line items.</p> : (
                <ul className={k.tasks}>
                  {lines.map((l, i) => (
                    <li key={i} className={k.task} style={{ gridTemplateColumns: 'minmax(0,1fr) auto' }}>
                      <span className={k.taskText}><strong>{l.name}</strong>{l.description && <span>{l.description}</span>}</span>
                      <span className={k.count}>{formatLineMoney(l.amount_cents)}</span>
                    </li>
                  ))}
                </ul>
              )}
              {inv.notes && <p className={w.muted} style={{ whiteSpace: 'pre-wrap', fontSize: 13 }}>{inv.notes}</p>}
            </section>
            <section className={k.card}>
              <div className={k.cardHead}><h2 className={k.cardTitle}>History</h2></div>
              <ul className={k.tasks}>
                {history.map((h) => (
                  <li key={h.key} className={k.task} style={{ gridTemplateColumns: 'minmax(0,1fr)' }}>
                    <span className={k.taskText}><strong>{h.text}</strong><span>{formatDate(h.at)}{h.meta ? ` · ${h.meta}` : ''}</span></span>
                  </li>
                ))}
              </ul>
            </section>
          </div>
        </>
      )}
    </div>
  );
}
