// Signing emails: a receipt to the client, a notification to Lauren.
//
// Both are best-effort. A signature is recorded in the database before any
// mail is attempted, and a mail failure never fails the signing — the client
// has already agreed, and losing that because an SMTP call timed out would
// be the worse outcome. Failures are logged instead.

import 'server-only';
import { Resend } from 'resend';
import { BRAND, brandEmail, button, esc, links, note, paragraph, rows, signoff } from '@/lib/emailLayout';

export interface SigningEmailData {
  proposalTitle: string;
  signerName: string;
  signerEmail: string;
  signerTitle: string | null;
  typedName: string;
  signedAt: string;
  totalLabel: string;
  depositLabel: string;
  depositPercent: number;
  /** Pay over time (migration 069): how many payments; depositLabel is then the first one. */
  planPayments?: number | null;
  proposalUrl: string;
  printUrl: string;
  portalUrl: string;
  adminUrl: string;
  /** No portal yet: the deposit invoice comes once Lauren sets one up (src/lib/acceptedPortal.ts). */
  needsSetup?: boolean;
  /** Where Lauren sets their portal up. */
  setupUrl?: string;
  contentHash: string;
  ipAddress: string | null;
  /** Phases (migration 062): what they approved, and where Lauren makes the estimate. No deposit then. */
  phases?: { names: string[]; makeUrl: string } | null;
  /** Price ranges (migration 063): approved at a low – high price; Lauren makes the final estimate. No deposit then. */
  range?: { label: string; makeUrl: string } | null;
  /** Pay over time on request (migration 082): they chose it; no invoice until Lauren sets up the plan here. */
  payOverTime?: { setupUrl: string } | null;
  /** The rendered proposal, attached to the client's receipt when available. */
  pdf?: { filename: string; content: Buffer } | null;
}

/** Sent to the client. Restates what they approved and what happens next. */
function clientReceipt(d: SigningEmailData) {
  return brandEmail({
    title: `Approved — ${d.proposalTitle}`,
    preheader: d.range ? `Your receipt for ${d.proposalTitle}. Next step: the estimate with your final price.` : d.payOverTime ? `Your receipt for ${d.proposalTitle}. Next step: your payment plan.` : d.phases ? `Your receipt for ${d.proposalTitle}. Next step: the estimate for your first phase.` : `Your receipt for ${d.proposalTitle}. Next step: ${d.planPayments ? 'your first payment' : `the ${d.depositPercent}% deposit`}.`,
    eyebrow: 'Proposal approved',
    accent: 'green',
    heading: 'Thank you!',
    body: [
      paragraph(
        `You approved <strong style="color:#000;">${esc(d.proposalTitle)}</strong> on ${esc(d.signedAt)}. This email is your receipt, so keep it for your records.`,
        { html: true },
      ),
      ...(d.range ? [
        rows([
          { label: 'Signed by', value: d.typedName },
          { label: 'Price range', value: d.range.label, strong: true },
        ]),
        paragraph('Next step: Lauren will send you the estimate with the final price. Nothing is invoiced until you accept it.'),
      ] : d.phases ? [
        rows([
          { label: 'Signed by', value: d.typedName },
          { label: d.phases.names.length === 1 ? 'Phase approved' : 'Phases approved', value: d.phases.names.join(', '), strong: true },
        ]),
        paragraph('Next step: Lauren will send you the estimate for each phase you approved, with its payment terms. Nothing is invoiced until you accept it.'),
      ] : d.payOverTime ? [
        rows([
          { label: 'Signed by', value: d.typedName },
          { label: 'Total', value: d.totalLabel, strong: true },
          { label: 'Payment', value: 'Pay over time' },
        ]),
        paragraph('Next step: Lauren will set up your payment plan with you. Then your invoice comes to your client portal with each payment and its date. Nothing is due until then.'),
      ] : [
      rows([
        { label: 'Signed by', value: d.typedName },
        { label: 'Total', value: d.totalLabel },
        { label: d.planPayments ? `First payment (1 of ${d.planPayments})` : `Deposit due (${d.depositPercent}%)`, value: d.depositLabel, strong: true },
      ]),
      ...(d.needsSetup
        ? [paragraph('Next step: we’ll set up your client portal and email you there, where your invoice will be waiting. Work begins as soon as your first payment lands.')]
        : [paragraph('Next step: pay the deposit in your client portal. Work begins as soon as it lands.'), button(d.portalUrl, 'Pay the deposit')]),
      ]),
      links([
        { href: d.proposalUrl, label: 'Read the proposal again' },
        { href: d.printUrl, label: 'Save a PDF copy' },
      ]),
      signoff(),
    ].join('\n'),
  });
}

/** Sent to Lauren. Carries the audit detail, which the client's copy does not. */
function agencyNotification(d: SigningEmailData) {
  return brandEmail({
    title: `Signed: ${d.proposalTitle}`,
    eyebrow: 'Proposal signed',
    accent: 'green',
    heading: d.proposalTitle,
    body: [
      paragraph(`${d.signerName}${d.signerTitle ? ` · ${d.signerTitle}` : ''} <${d.signerEmail}> approved it on ${d.signedAt}.`),
      rows([
        { label: 'Typed signature', value: d.typedName },
        ...(d.phases
          ? [{ label: 'Phases approved', value: d.phases.names.join(', '), strong: true }]
          : d.range ? [{ label: 'Price range', value: d.range.label, strong: true }]
          : [{ label: 'Total', value: d.totalLabel }]),
        { label: 'IP address', value: d.ipAddress ?? 'not recorded' },
        { label: 'Content hash', value: d.contentHash, small: true },
        ...(d.phases || d.range ? [] : d.payOverTime ? [{ label: 'Payment', value: 'Pay over time', strong: true }] : [{ label: d.planPayments ? `First payment (1 of ${d.planPayments})` : 'Deposit due', value: d.depositLabel, strong: true }]),
      ]),
      ...(d.phases ? [paragraph('Nothing has been invoiced. Make the estimate for the phase you’re starting and send it.'), button(d.phases.makeUrl, 'Make the estimate')] : []),
      ...(d.range && !d.phases ? [paragraph('Nothing has been invoiced. Make the final estimate (start from the low or high end) and send it.'), button(d.range.makeUrl, 'Make the final estimate')] : []),
      ...(d.payOverTime ? [paragraph('They chose to pay over time. Nothing has been invoiced: set up their payment plan (the payments and when each is due) and send the invoice from the estimate.'), button(d.payOverTime.setupUrl, 'Set up the payment plan')] : []),
      ...(d.needsSetup && d.setupUrl
        ? [paragraph('They don’t have a client portal yet. Set it up from Home — one click makes their login, the project and the deposit invoice, and emails them.'), button(d.setupUrl, 'Set up their portal')]
        : []),
      button(d.adminUrl, 'Open in admin'),
    ].join('\n'),
  });
}

export interface DeclineEmailData {
  proposalTitle: string;
  declinedBy: string | null;
  declinerEmail: string | null;
  reason: string;
  declinedAt: string;
  totalLabel: string;
  proposalUrl: string;
  adminUrl: string;
  ipAddress: string | null;
}

/**
 * Sent to Lauren. A decline is the message she most needs to see quickly,
 * and the reason is the whole point of it — so the reason leads.
 */
function declineNotification(d: DeclineEmailData) {
  return brandEmail({
    title: `Declined: ${d.proposalTitle}`,
    eyebrow: 'Proposal declined',
    accent: 'orange',
    heading: d.proposalTitle,
    body: [
      paragraph(`${d.declinedBy ?? 'The client'} declined on ${d.declinedAt}.`),
      note(d.reason, 'Reason given'),
      rows([
        { label: 'Value', value: d.totalLabel },
        ...(d.declinerEmail ? [{ label: 'Email', value: d.declinerEmail }] : []),
        { label: 'IP address', value: d.ipAddress ?? 'not recorded' },
      ]),
      paragraph('Revising and publishing again reopens the proposal on the same link.', { size: 13, color: BRAND.muted }),
      button(d.adminUrl, 'Open in admin'),
    ].join('\n'),
  });
}

/** A short acknowledgement, only if they left an address. */
function declineAcknowledgement(d: DeclineEmailData) {
  return brandEmail({
    title: `Thanks for letting us know — ${d.proposalTitle}`,
    heading: 'Thanks for letting us know',
    body: [
      paragraph(
        `We have noted that you are not moving ahead with <strong style="color:#000;">${esc(d.proposalTitle)}</strong>, and why. There is nothing else you need to do.`,
        { html: true },
      ),
      paragraph('If anything changes, or you would like a revised version, just reply to this email.'),
      links([{ href: d.proposalUrl, label: 'Read the proposal again' }]),
      signoff(),
    ].join('\n'),
  });
}

/**
 * A decline is best-effort mail like the signing emails: the decision is
 * already recorded before either of these is attempted.
 */
export async function sendDeclineEmails(data: DeclineEmailData): Promise<void> {
  const apiKey = process.env.RESEND_API_KEY;
  const from = process.env.CONTACT_NOTIFY_FROM;
  const notifyTo = process.env.CONTACT_NOTIFY_TO;

  if (!apiKey || !from) {
    console.warn('Decline emails skipped: RESEND_API_KEY or CONTACT_NOTIFY_FROM is not set');
    return;
  }

  const resend = new Resend(apiKey);

  const results = await Promise.allSettled([
    notifyTo
      ? resend.emails.send({
          from,
          to: notifyTo,
          subject: `Declined: ${data.proposalTitle}`,
          html: declineNotification(data),
          text: `${data.proposalTitle} was declined on ${data.declinedAt}${data.declinedBy ? ` by ${data.declinedBy}` : ''}.\n\nReason:\n${data.reason}\n\nValue ${data.totalLabel}\nIP ${data.ipAddress ?? 'not recorded'}\n\n${data.adminUrl}`,
        })
      : Promise.resolve(null),
    data.declinerEmail
      ? resend.emails.send({
          from,
          to: data.declinerEmail,
          subject: `Thanks for letting us know — ${data.proposalTitle}`,
          html: declineAcknowledgement(data),
          text: `Thanks for letting us know you are not moving ahead with ${data.proposalTitle}. No further action is needed.\n\nIf anything changes, reply to this email.\n\n${data.proposalUrl}`,
        })
      : Promise.resolve(null),
  ]);

  results.forEach((result, index) => {
    if (result.status === 'rejected') {
      console.error(`Decline email ${index === 0 ? 'to agency' : 'to client'} failed:`, result.reason);
    }
  });
}

export async function sendSigningEmails(data: SigningEmailData): Promise<void> {
  const apiKey = process.env.RESEND_API_KEY;
  const from = process.env.CONTACT_NOTIFY_FROM;
  const notifyTo = process.env.CONTACT_NOTIFY_TO;

  if (!apiKey || !from) {
    console.warn('Signing emails skipped: RESEND_API_KEY or CONTACT_NOTIFY_FROM is not set');
    return;
  }

  const resend = new Resend(apiKey);

  const results = await Promise.allSettled([
    resend.emails.send({
      from,
      to: data.signerEmail,
      subject: `Approved — ${data.proposalTitle}`,
      html: clientReceipt(data),
      text: data.range
        ? `You approved ${data.proposalTitle} on ${data.signedAt}.\n\nPrice range: ${data.range.label}\n\nNext step: Lauren will send you the estimate with the final price. Nothing is invoiced until you accept it.\nRead the proposal: ${data.proposalUrl}`
        : data.payOverTime
        ? `You approved ${data.proposalTitle} on ${data.signedAt}.\n\nTotal ${data.totalLabel}\nPayment: pay over time\n\nNext step: Lauren will set up your payment plan with you, then your invoice comes to your client portal with each payment and its date. Nothing is due until then.\nRead the proposal: ${data.proposalUrl}`
        : data.phases
        ? `You approved ${data.proposalTitle} on ${data.signedAt}.\n\nPhases approved: ${data.phases.names.join(', ')}\n\nNext step: Lauren will send you the estimate for each phase you approved. Nothing is invoiced until you accept it.\nRead the proposal: ${data.proposalUrl}`
        : `You approved ${data.proposalTitle} on ${data.signedAt}.\n\nTotal ${data.totalLabel}\n${data.planPayments ? `First payment (1 of ${data.planPayments})` : `Deposit due (${data.depositPercent}%)`} ${data.depositLabel}\n\n${data.needsSetup ? 'Next step: we’ll set up your client portal and email you there, where your deposit invoice will be waiting.' : `Pay the deposit: ${data.portalUrl}`}\nRead the proposal: ${data.proposalUrl}`,
      // A signed proposal is a document the client should be able to keep
      // without depending on a link staying live.
      ...(data.pdf
        ? { attachments: [{ filename: data.pdf.filename, content: data.pdf.content }] }
        : {}),
    }),
    notifyTo
      ? resend.emails.send({
          from,
          to: notifyTo,
          subject: `Signed: ${data.proposalTitle}`,
          html: agencyNotification(data),
          text: `${data.proposalTitle} was signed by ${data.signerName} <${data.signerEmail}> on ${data.signedAt}.\n\n${data.phases ? `Phases approved: ${data.phases.names.join(', ')}\nMake the estimate: ${data.phases.makeUrl}` : data.range ? `Price range: ${data.range.label}\nMake the final estimate: ${data.range.makeUrl}` : data.payOverTime ? `Total ${data.totalLabel}\nThey chose to pay over time. Set up the plan: ${data.payOverTime.setupUrl}` : `Total ${data.totalLabel}\n${data.planPayments ? 'First payment' : 'Deposit'} ${data.depositLabel}`}\nIP ${data.ipAddress ?? 'not recorded'}\nHash ${data.contentHash}\n\n${data.adminUrl}`,
        })
      : Promise.resolve(null),
  ]);

  results.forEach((result, index) => {
    if (result.status === 'rejected') {
      console.error(`Signing email ${index === 0 ? 'to client' : 'to agency'} failed:`, result.reason);
    }
  });
}
