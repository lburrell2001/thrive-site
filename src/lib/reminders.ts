// Admin reminders: nudge a client about something waiting on them.
//
// Each kind of target knows who to contact, whether a reminder still makes
// sense (a paid invoice does not need one), and what to say. Every send is
// logged to client_reminders, successful or not, so admin can see when a
// client was last chased and on which channel.

import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import { z } from 'zod';
import { dueNow, type DepositFields } from './invoiceDeposit';
import {
  crmContact,
  deliver,
  portalContact,
  proposalClientContact,
  smsBlockedReason,
  type ClientMessage,
  type Contact,
  type DeliveryReport,
} from '@/lib/clientNotify';

import { contractContact, contractMessage, signUrl, type ContractRow } from '@/lib/contractRepo';

export const reminderTargetSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('invoice'), id: z.string().uuid() }),
  z.object({ kind: z.literal('portal_proposal'), id: z.string().uuid() }),
  z.object({ kind: z.literal('proposal'), id: z.string().uuid() }),
  z.object({ kind: z.literal('onboarding'), clientId: z.string().uuid() }),
  // An assigned questionnaire (client_questionnaires id) not yet submitted.
  z.object({ kind: z.literal('questionnaire'), id: z.string().uuid() }),
  // An asset request (075) still waiting on the client.
  z.object({ kind: z.literal('asset_request'), id: z.string().uuid() }),
  // A color palette (088) waiting on the client: pick colors or approve hers.
  z.object({ kind: z.literal('color_palette'), id: z.string().uuid() }),
  // A contract (078) waiting to be signed.
  z.object({ kind: z.literal('contract'), id: z.string().uuid() }),
  z.object({
    kind: z.literal('custom'),
    clientId: z.string().uuid(),
    // Optional so the dialog can preview before a subject is typed.
    subject: z.string().trim().max(160).optional(),
  }),
  // A free-form message to anyone in the CRM, portal login or not.
  z.object({
    kind: z.literal('crm_contact'),
    id: z.string().uuid(),
    subject: z.string().trim().max(160).optional(),
  }),
]);

export type ReminderTarget = z.infer<typeof reminderTargetSchema>;

/** Targets whose note is the whole message, with a subject Lauren writes. */
function isFreeForm(
  target: ReminderTarget,
): target is Extract<ReminderTarget, { kind: 'custom' | 'crm_contact' }> {
  return target.kind === 'custom' || target.kind === 'crm_contact';
}

export const sendReminderSchema = z
  .object({
    target: reminderTargetSchema,
    channels: z.object({ email: z.boolean(), sms: z.boolean() }),
    note: z.string().trim().max(600).optional(),
  })
  .refine((v) => v.channels.email || v.channels.sms, { message: 'Choose email, text, or both' })
  .refine((v) => !isFreeForm(v.target) || Boolean(v.target.subject), {
    message: 'Add a subject',
  })
  .refine((v) => !isFreeForm(v.target) || Boolean(v.note), {
    message: 'Write the message to send',
  });

export type SendReminderInput = z.infer<typeof sendReminderSchema>;

interface Prepared {
  contact: Contact;
  message: ClientMessage;
  /** Short description for the dialog, e.g. "Invoice INV-004 · $1,200 overdue". */
  summary: string;
  targetType: ReminderTarget['kind'];
  targetId: string | null;
}

export class ReminderError extends Error {}

function money(cents: number, currency = 'USD') {
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency,
    minimumFractionDigits: cents % 100 === 0 ? 0 : 2,
  }).format(cents / 100);
}

/** "TheSocialReserve-Proposal-Sept2026.pdf" → "The Social Reserve Proposal Sept2026". */
function displayName(fileName: string) {
  return fileName
    .replace(/\.[a-z0-9]{2,5}$/i, '')
    .replace(/[-_]+/g, ' ')
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/\s+/g, ' ')
    .trim();
}

function day(value: string) {
  return new Date(`${value.slice(0, 10)}T00:00:00`).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
  });
}

async function prepare(db: SupabaseClient, target: ReminderTarget, site: string): Promise<Prepared> {
  switch (target.kind) {
    case 'invoice': {
      const pick = (cols: string) => db.from('portal_invoices').select(cols).eq('id', target.id).maybeSingle();
      let found = await pick('id, client_id, invoice_number, project_name, amount_cents, due_date, status, deposit_cents, deposit_due_date, deposit_paid_at, balance_open, declined_at, installments');
      if (found.error) found = await pick('id, client_id, invoice_number, project_name, amount_cents, due_date, status, deposit_cents, deposit_due_date, deposit_paid_at, balance_open, declined_at');
      if (found.error) found = await pick('id, client_id, invoice_number, project_name, amount_cents, due_date, status, deposit_cents, deposit_due_date, deposit_paid_at, balance_open');
      if (found.error) found = await pick('id, client_id, invoice_number, project_name, amount_cents, due_date, status');
      const inv = found.data as unknown as (DepositFields & { id: string; client_id: string; invoice_number: string; project_name: string }) | null;
      if (!inv) throw new ReminderError('Invoice not found');
      if (inv.status === 'paid') throw new ReminderError('That invoice is already paid');
      // Waiting on the agreement (078): remind them to sign it instead.
      const { data: hold } = await db.from('portal_invoices').select('contract_hold_id').eq('id', target.id).maybeSingle();
      if (hold?.contract_hold_id) throw new ReminderError('Pay is locked until they sign the agreement. Remind them about the contract (Sales → Contracts) instead');
      // A deposit invoice is chased for the part due now; a balance on hold isn't due.
      const due = dueNow(inv);
      if (due.kind === 'held') throw new ReminderError('The deposit is paid and the balance isn’t open yet, so nothing is due');
      if (due.kind === 'declined') throw new ReminderError('They declined this invoice. Reopen it on their Client tab first');
      if (due.kind !== 'pay') throw new ReminderError('That invoice is already paid');
      const contact = await portalContact(db, inv.client_id);
      if (!contact) throw new ReminderError('Client not found');

      const dueDate = due.dueDate ?? inv.due_date;
      const overdue = dueDate < new Date().toISOString().slice(0, 10);
      // "the deposit on ", "the balance on ", "payment 2 of 3 on " (pay over time, 069).
      const partWord = due.of ? `payment ${due.index! + 1} of ${due.of} on ` : due.part === 'deposit' ? 'the deposit on ' : due.part === 'balance' ? 'the balance on ' : '';
      const amount = money(due.cents);
      const when = overdue ? `was due ${day(dueDate)}` : `is due ${day(dueDate)}`;
      return {
        contact,
        targetType: 'invoice',
        targetId: inv.id,
        summary: `${partWord ? `${partWord.replace(/^the /, '')[0].toUpperCase()}${partWord.replace(/^the /, '').slice(1)}` : ''}Invoice ${inv.invoice_number} · ${amount} ${overdue ? 'overdue' : `due ${day(dueDate)}`}`,
        message: {
          subject: overdue
            ? `Past due: ${partWord}invoice ${inv.invoice_number} — ${amount}`
            : `Reminder: ${partWord}invoice ${inv.invoice_number} — ${amount} due ${day(dueDate)}`,
          eyebrow: 'Friendly reminder',
          headline: `${partWord ? `${partWord[0].toUpperCase()}${partWord.slice(1)}` : ''}${partWord ? 'invoice' : 'Invoice'} ${inv.invoice_number} for ${amount} ${when}. You can pay it securely in your portal.`,
          detail: [inv.project_name && `Project: ${inv.project_name}`, `Amount: ${amount}`, `Due: ${day(dueDate)}`]
            .filter(Boolean)
            .join('\n'),
          ctaUrl: `${site}/portal/invoices`,
          ctaLabel: 'Pay invoice',
          sms: `Friendly reminder, ${partWord}invoice ${inv.invoice_number} for ${amount} ${when}. Pay here:`,
        },
      };
    }

    case 'portal_proposal': {
      const { data: p } = await db
        .from('portal_proposals')
        .select('id, client_id, name, status')
        .eq('id', target.id)
        .maybeSingle();
      if (!p) throw new ReminderError('Proposal not found');
      if (p.status === 'signed') throw new ReminderError('That proposal is already signed');
      const contact = await portalContact(db, p.client_id);
      if (!contact) throw new ReminderError('Client not found');
      return {
        contact,
        targetType: 'portal_proposal',
        targetId: p.id,
        summary: `Proposal · ${p.name}`,
        message: {
          subject: `Reminder: your proposal is waiting — ${p.name}`,
          eyebrow: 'Friendly reminder',
          headline: 'Your proposal is still waiting for your review and signature. Download it from your portal, sign it, and upload it back whenever you are ready.',
          detail: displayName(p.name),
          ctaUrl: `${site}/portal/files`,
          ctaLabel: 'Review proposal',
          sms: `Friendly reminder, your proposal "${displayName(p.name)}" is waiting for your signature:`,
        },
      };
    }

    case 'proposal': {
      const { data: p } = await db
        .from('proposals')
        .select('id, slug, access_token, title, status, client_id, valid_until, total_cents, currency')
        .eq('id', target.id)
        .maybeSingle();
      if (!p) throw new ReminderError('Proposal not found');
      if (p.status === 'draft') throw new ReminderError('Publish the proposal before sending a reminder');
      if (p.status === 'signed') throw new ReminderError('That proposal is already signed');
      if (p.status === 'declined') throw new ReminderError('The client declined this proposal');
      if (!p.client_id) throw new ReminderError('This proposal has no client attached');
      const contact = await proposalClientContact(db, p.client_id);
      if (!contact) throw new ReminderError('Client not found');

      const expires = p.valid_until ? ` It is valid until ${day(p.valid_until)}.` : '';
      return {
        contact,
        targetType: 'proposal',
        targetId: p.id,
        summary: `Proposal · ${p.title} · ${money(p.total_cents, p.currency)}`,
        message: {
          subject: `Reminder: ${p.title}`,
          eyebrow: 'Friendly reminder',
          headline: `Your proposal "${p.title}" is ready for you to review and approve.${expires}`,
          detail: 'You can read it, ask questions, and sign online in a couple of minutes.',
          ctaUrl: `${site}/p/${p.slug}?t=${p.access_token}`,
          ctaLabel: 'Review proposal',
          sms: `Friendly reminder, your proposal "${p.title}" is ready to review and sign:`,
        },
      };
    }

    case 'onboarding': {
      const contact = await portalContact(db, target.clientId);
      if (!contact) throw new ReminderError('Client not found');
      const { data: steps } = await db
        .from('portal_onboarding_steps')
        .select('title, completed')
        .eq('client_id', target.clientId)
        .order('step_number');
      const open = (steps ?? []).filter((s) => !s.completed);
      if (open.length === 0) throw new ReminderError('Onboarding is already complete');
      return {
        contact,
        targetType: 'onboarding',
        targetId: null,
        summary: `Onboarding · ${open.length} step${open.length === 1 ? '' : 's'} left`,
        message: {
          subject: 'Reminder: a few onboarding steps left',
          eyebrow: 'Friendly reminder',
          headline: `You have ${open.length} onboarding step${open.length === 1 ? '' : 's'} left before we can get fully underway.`,
          detail: open.map((s) => `• ${s.title}`).join('\n'),
          ctaUrl: `${site}/portal/onboarding`,
          ctaLabel: 'Finish onboarding',
          sms: `Friendly reminder, you have ${open.length} onboarding step${open.length === 1 ? '' : 's'} left. Finish here:`,
        },
      };
    }

    case 'questionnaire': {
      const { data: a } = await db
        .from('client_questionnaires')
        .select('id, client_id, status, questionnaire_id')
        .eq('id', target.id)
        .maybeSingle();
      if (!a) throw new ReminderError('Questionnaire not found');
      if (a.status === 'submitted') throw new ReminderError('This questionnaire has already been submitted');
      const contact = await portalContact(db, a.client_id);
      if (!contact) throw new ReminderError('Client not found');
      const { data: qn } = await db.from('questionnaires').select('title').eq('id', a.questionnaire_id).maybeSingle();
      const title = qn?.title ?? 'onboarding';
      const started = a.status === 'in_progress' || a.status === 'reopened';
      return {
        contact,
        targetType: 'questionnaire',
        targetId: a.id,
        summary: `Questionnaire · ${title}`,
        message: {
          subject: `Reminder: your ${title} questionnaire`,
          eyebrow: 'Friendly reminder',
          headline: started
            ? `Your ${title} questionnaire is partly done. Pick up where you left off whenever you're ready.`
            : `Your ${title} questionnaire is waiting for you. It saves as you go, so you can do a little at a time.`,
          detail: 'Your answers help us get your project started on the right foot.',
          ctaUrl: `${site}/portal/onboarding/${a.id}`,
          ctaLabel: started ? 'Continue the questionnaire' : 'Start the questionnaire',
          sms: `Friendly reminder, your ${title} questionnaire is waiting in your client portal:`,
        },
      };
    }

    case 'asset_request': {
      const { data: r } = await db
        .from('asset_requests')
        .select('id, client_id, title, status, due_date')
        .eq('id', target.id)
        .maybeSingle();
      if (!r) throw new ReminderError('Request not found');
      if (r.status === 'received') throw new ReminderError('You’ve already marked this received');
      const { data: items } = await db.from('asset_request_items').select('label, files, link, client_note, unavailable').eq('request_id', r.id).order('position');
      const left = (items ?? []).filter((i) => !(Array.isArray(i.files) && i.files.length) && !i.link && !i.client_note && !i.unavailable).map((i) => i.label);
      // Sent back with some items still missing: they can add more and "Send the update".
      if (r.status === 'submitted' && !left.length) throw new ReminderError('They’ve already sent everything');
      const contact = await portalContact(db, r.client_id);
      if (!contact) throw new ReminderError('Client not found');
      const due = r.due_date ? ` by ${day(r.due_date)}` : '';
      return {
        contact,
        targetType: 'asset_request',
        targetId: r.id,
        summary: `Files requested · ${r.title}${left.length ? ` · ${left.length} still to send` : ''}`,
        message: {
          subject: `Reminder: files for ${r.title}`,
          eyebrow: 'Friendly reminder',
          headline: `I’m still waiting on a few files for ${r.title}${due}. Send them when you can so we can keep moving.`,
          detail: left.length ? [...(r.status === 'submitted' ? ['Thanks for what you’ve sent so far.'] : []), 'Still to send:', ...left.map((l) => `• ${l}`)].join('\n') : 'Open the request and press Send when it’s all there.',
          ctaUrl: `${site}/portal/assets?r=${r.id}`,
          ctaLabel: 'Send the files',
          sms: `Friendly reminder, I still need a few files for ${r.title}${due}. Upload them in your client portal:`,
        },
      };
    }

    case 'color_palette': {
      const { data: r } = await db.from('color_palettes').select('id, client_id, title, kind, status, colors').eq('id', target.id).maybeSingle();
      if (!r) throw new ReminderError('Palette not found');
      if (r.status !== 'open') throw new ReminderError('They’ve already answered this one');
      const contact = await portalContact(db, r.client_id);
      if (!contact) throw new ReminderError('Client not found');
      const pick = r.kind === 'request' && !(Array.isArray(r.colors) && r.colors.length);
      return {
        contact,
        targetType: 'color_palette',
        targetId: r.id,
        summary: `Color palette · ${r.title}`,
        message: {
          subject: `Reminder: ${pick ? 'pick your colors' : 'your color palette'} for ${r.title}`,
          eyebrow: 'Friendly reminder',
          headline: pick
            ? `I’d still love to see the colors you have in mind for ${r.title}.`
            : `Your color palette for ${r.title} is waiting for you. Approve it, or make your own version.`,
          detail: 'It only takes a minute in your client portal.',
          ctaUrl: `${site}/portal/colors?p=${r.id}`,
          ctaLabel: pick ? 'Pick your colors' : 'See the palette',
          sms: `Friendly reminder, your color palette for ${r.title} is waiting in your client portal:`,
        },
      };
    }

    case 'contract': {
      const { data: c } = await db.from('contracts').select('*').eq('id', target.id).maybeSingle();
      if (!c) throw new ReminderError('Contract not found');
      if (c.status !== 'sent') throw new ReminderError(c.status === 'signed' ? 'They’ve already signed it' : 'That contract was replaced or cancelled');
      const contact = await contractContact(db, c as ContractRow);
      if (!contact) throw new ReminderError('No email address for them');
      const url = await signUrl(db, c as ContractRow);
      if (!url) throw new ReminderError('The estimate it was sent with is gone. Send a fresh contract instead');
      return {
        contact,
        targetType: 'contract',
        targetId: c.id,
        summary: `${c.title} · sent ${day(c.sent_at)}, not signed yet`,
        message: contractMessage(c as ContractRow, url, true),
      };
    }

    case 'custom': {
      const contact = await portalContact(db, target.clientId);
      if (!contact) throw new ReminderError('Client not found');
      return {
        contact,
        targetType: 'custom',
        targetId: null,
        summary: 'Custom message',
        message: {
          subject: target.subject || 'A note from Thrive Creative Studios',
          eyebrow: 'A note from Lauren',
          headline: '',
          ctaUrl: `${site}/portal/dashboard`,
          ctaLabel: 'Open your portal',
          // The note is the whole message; smsText appends it.
          sms: '',
        },
      };
    }

    case 'crm_contact': {
      const contact = await crmContact(db, target.id);
      if (!contact) throw new ReminderError('Contact not found');
      const portal = Boolean(contact.portalClientId);
      return {
        contact,
        targetType: 'crm_contact',
        targetId: target.id,
        summary: 'Message',
        message: {
          subject: target.subject || 'A note from Thrive Creative Studios',
          eyebrow: 'A note from Lauren',
          headline: '',
          // Only portal clients have somewhere to go.
          ctaUrl: portal ? `${site}/portal/dashboard` : '',
          ctaLabel: portal ? 'Open your portal' : '',
          sms: '',
        },
      };
    }
  }
}

export interface ReminderLogRow {
  id: string;
  target_type: string;
  target_id: string | null;
  subject: string;
  note: string | null;
  email_status: string;
  email_to: string | null;
  email_error: string | null;
  sms_status: string;
  sms_to: string | null;
  sms_error: string | null;
  created_at: string;
}

export async function recentReminders(
  db: SupabaseClient,
  target: ReminderTarget,
  limit = 5,
): Promise<ReminderLogRow[]> {
  let query = db.from('client_reminders').select('*').eq('target_type', target.kind);
  query =
    'id' in target
      ? query.eq('target_id', target.id)
      : query.eq('portal_client_id', target.clientId);
  const { data } = await query.order('created_at', { ascending: false }).limit(limit);
  return (data ?? []) as ReminderLogRow[];
}

export interface ReminderPreview {
  summary: string;
  recipient: string;
  email: string | null;
  phone: string | null;
  smsAvailable: boolean;
  smsBlockedReason: string | null;
  /** Set for proposal recipients, whose number can be edited from the dialog. */
  proposalClientId: string | null;
  history: ReminderLogRow[];
}

/** What the reminder dialog shows before anything is sent. */
export async function previewReminder(
  db: SupabaseClient,
  target: ReminderTarget,
  site: string,
): Promise<ReminderPreview> {
  const prepared = await prepare(db, target, site);
  const blocked = smsBlockedReason(prepared.contact);
  return {
    summary: prepared.summary,
    recipient: prepared.contact.name,
    email: prepared.contact.email,
    phone: prepared.contact.phone,
    smsAvailable: !blocked,
    smsBlockedReason: blocked,
    proposalClientId:
      prepared.contact.smsSource === 'portal' ? null : prepared.contact.proposalClientId,
    history: await recentReminders(db, target),
  };
}

export interface ReminderResult extends DeliveryReport {
  reminder: ReminderLogRow | null;
}

export async function sendReminder(
  db: SupabaseClient,
  input: SendReminderInput,
  site: string,
): Promise<ReminderResult> {
  const prepared = await prepare(db, input.target, site);
  const note = input.note || null;
  const message: ClientMessage =
    isFreeForm(input.target)
      ? { ...prepared.message, headline: note ?? '', note: null, sms: note }
      : { ...prepared.message, note };

  const report = await deliver(db, prepared.contact, message, input.channels, { fromInbox: true });

  const { data: reminder, error } = await db
    .from('client_reminders')
    .insert({
      target_type: prepared.targetType,
      target_id: prepared.targetId,
      portal_client_id:
        'clientId' in input.target ? input.target.clientId : prepared.contact.portalClientId,
      proposal_client_id: prepared.contact.proposalClientId,
      subject: message.subject,
      note,
      email_status: report.email.status,
      email_to: report.email.to,
      email_error: report.email.error,
      sms_status: report.sms.status,
      sms_to: report.sms.to,
      sms_error: report.sms.error,
    })
    .select('*')
    .single();
  if (error) console.error('Reminder sent but not logged:', error.message);

  return { ...report, reminder: (reminder as ReminderLogRow | null) ?? null };
}
