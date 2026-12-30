// The client's estimate: /e/<id>?t=<token>, opened from the Send email. At
// the bottom: export the PDF, or accept — which turns it into an invoice in
// their portal (see accept/route.ts).

import { after } from 'next/server';
import { LinkHelp } from '@/components/LinkHelp';
import { proposalServiceClient } from '@/lib/proposalAccess';
import { reportBrokenLink } from '@/lib/linkRecovery';
import { SITE_URL } from '@/lib/seo';
import { estimateForClientPdf, loadClientEstimate } from '@/lib/estimateAccess';
import { EstimatePaper, estimateTotalLabel } from '@/components/estimate/EstimatePaper';
import { EstimateActions } from './EstimateActions';
import { planOf } from '@/lib/paymentPlan';
import { EstimateChoices } from './EstimateChoices';
import { hasChoices, hasRange, isPhased } from '@/lib/lineItems';
import { EstimatePhases } from './EstimatePhases';
import { choiceTotal } from '@/lib/estimateChoice';
import { contractForEstimatePage } from '@/lib/contractRepo';
import { ContractSign } from './ContractSign';
import { isPartnerEstimate } from '@/lib/partnerEstimate';

type PageProps = { params: Promise<{ id: string }>; searchParams: Promise<{ t?: string | string[] }> };

const day = (s: string) => new Date(`${s.slice(0, 10)}T12:00:00`).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' });

export default async function ClientEstimatePage({ params, searchParams }: PageProps) {
  const { id } = await params;
  const t = (await searchParams).t;
  const token = Array.isArray(t) ? t[0] : t;
  const est = await loadClientEstimate(id, token);
  // A link missing its key (cut off by a mail app, or half copied): never a
  // dead end — the client can get a fresh link, and Lauren is told.
  if (!est) {
    if (/^[0-9a-f-]{36}$/i.test(id)) {
      after(async () => {
        const { data } = await proposalServiceClient().from('estimates').select('estimate_number, title, client_name, status, access_token').eq('id', id).maybeSingle();
        if (data && data.status !== 'draft') {
          await reportBrokenLink(proposalServiceClient(), {
            key: `estimate:${id}`, label: `Estimate ${data.estimate_number}${data.title ? ` (${data.title})` : ''}`,
            client: data.client_name || null, path: `/admin/invoices?estimate=${id}`, clientUrl: `${SITE_URL}/e/${id}?t=${data.access_token}`,
          });
        }
      });
    }
    return <LinkHelp kind="estimate" path={`/e/${id}`} />;
  }

  const pdf = estimateForClientPdf(est);
  const accepted = !!est.accepted_at;
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Chicago' }).format(new Date());
  const expired = !accepted && !!est.valid_until && est.valid_until < today;
  // Phases (migration 062): approved phases, not a total; Lauren sends an estimate for them.
  const phased = isPhased(est.line_items);
  const approvedPhases = est.selection?.phases ?? [];
  // The agreement (078): once accepted, the one waiting on them (or their signed copy) is signed here.
  const contract = accepted ? await contractForEstimatePage(proposalServiceClient(), est.id).catch(() => null) : null;
  // A subcontract job: partner pricing for their own proposal, accepted once their client decides.
  let partner = false;
  if (!accepted && est.status !== 'declined') {
    const { data: deal } = await proposalServiceClient().from('estimates').select('crm_deal_id').eq('id', est.id).maybeSingle();
    partner = await isPartnerEstimate(proposalServiceClient(), { crm_deal_id: deal?.crm_deal_id ?? null }).catch(() => false);
  }

  return (
    <main>
      {accepted && phased && (
        <p className="proposalNotice proposalNoticeGood">
          Approved{est.accepted_by ? ` by ${est.accepted_by}` : ''} on {day(est.accepted_at!)}
          {approvedPhases.length ? `: ${approvedPhases.join(', ')}` : ''}. We’ll send you the estimate for {approvedPhases.length === 1 ? 'that phase' : 'each phase'} before any invoice.
        </p>
      )}
      {accepted && !phased && hasRange(est.line_items) && !est.invoice_id && (
        <p className="proposalNotice proposalNoticeGood">
          Accepted{est.accepted_by ? ` by ${est.accepted_by}` : ''} on {day(est.accepted_at!)}. We’ll send you the estimate with the final price before anything is invoiced.
        </p>
      )}
      {accepted && !phased && !(hasRange(est.line_items) && !est.invoice_id) && (
        <p className="proposalNotice proposalNoticeGood">
          Accepted{est.accepted_by ? ` by ${est.accepted_by}` : ''} on {day(est.accepted_at!)}.{' '}
          {est.invoice_id ? (<>Your invoice is ready in your client portal.{' '}
            <a href="/portal/invoices" style={{ color: 'inherit', fontWeight: 700 }}>Open your portal →</a></>)
            : est.pay_over_time_requested_at && !planOf(est.payment_plan) ? 'You chose to pay over time: Lauren will be in touch to set up your payment plan, then send your invoice to your client portal.'
            : 'We’ll set up your client portal and send your invoice there.'}
        </p>
      )}
      {est.status === 'declined' && !accepted && (
        <p className="proposalNotice">
          You let us know you’re not going ahead{est.declined_at ? ` on ${day(est.declined_at)}` : ''}{est.decline_reason ? `: “${est.decline_reason}”` : '.'} Changed your mind? Reply to the email this came in and we’ll reopen it.
        </p>
      )}
      {partner && !expired && (
        <p className="proposalNotice proposalNoticePartner">
          <strong>Partner pricing for your proposal.</strong> Use these prices in your proposal to your client{est.valid_until ? `; they’re held until ${day(est.valid_until)}` : ''}. There’s nothing to accept yet: once your client decides, come back to this page and accept {isPhased(est.line_items) ? 'the phases they want' : hasChoices(est.line_items) ? 'the option they picked (and any add-ons)' : 'it'}. Export PDF at the bottom saves a copy.
        </p>
      )}
      {expired && (
        <p className="proposalNotice proposalNoticeWarn">
          This estimate was good until {day(est.valid_until!)}. Reply to the email it came in and we’ll send a fresh one.
        </p>
      )}

      {phased && !accepted ? (
        <EstimatePhases
          id={est.id}
          token={token!}
          pdf={pdf}
          clientName={est.client_name || null}
          canAccept={!expired && est.status !== 'declined' && est.status !== 'invoiced'}
          declined={est.status === 'declined'}
        />
      ) : hasChoices(est.line_items) && !accepted ? (
        <EstimateChoices
          id={est.id}
          token={token!}
          pdf={pdf}
          clientName={est.client_name || null}
          // Nothing is preselected: the client picks an option before accepting.
          initial={{ tier: est.selection?.tier ?? null, optional: est.selection?.optional ?? [] }}
          initialTotal={(() => { const c = choiceTotal(est.line_items, est.selection); return { cents: c.total_cents, split: c.split, label: c.label }; })()}
          canAccept={!expired && est.status !== 'declined' && est.status !== 'invoiced'}
          declined={est.status === 'declined'}
          invoiced={!!est.invoice_id}
          ranged={hasRange(est.line_items)}
        />
      ) : (<>
      <EstimatePaper pdf={pdf} clientName={est.client_name || null} />

      <EstimateActions
        id={est.id}
        token={token!}
        pdf={pdf}
        clientName={est.client_name || null}
        totalLabel={estimateTotalLabel(pdf)}
        accepted={accepted || est.status === 'invoiced'}
        canAccept={!accepted && !expired && est.status !== 'declined' && est.status !== 'invoiced'}
        declined={est.status === 'declined'}
        invoiced={!!est.invoice_id}
        ranged={hasRange(est.line_items)}
      />
      </>)}

      {contract && contract.status !== 'void' && (
        <ContractSign
          estimateId={est.id}
          token={token!}
          clientName={est.client_name || null}
          contract={{ id: contract.id, title: contract.title, body: contract.body, status: contract.status, signed_name: contract.signed_name, signed_at: contract.signed_at, signature_hash: contract.signature_hash }}
        />
      )}
    </main>
  );
}
