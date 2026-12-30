import { autopayFor, offerAutopay, setScheduleAmount, stopAutopay } from '@/lib/autopayRepo';
import { NextRequest, NextResponse, after } from 'next/server';
import { markCompletion } from '@/lib/projectWork';
import { archiveProject, restoreProject, deleteProject } from '@/lib/projectArchive';
import { projectChecklistFromInvoice } from '@/lib/projectWork';
import { needsWelcome, welcomeDoneAt } from '@/lib/portalWelcome';
import { recipientForPortalClient } from '@/lib/proposalRecipients';
import { createClient } from '@supabase/supabase-js';
import { revalidatePath } from 'next/cache';
import { sendPaymentReceipt } from '@/lib/paymentReceipt';
import { dueNow, planFor } from '@/lib/invoiceDeposit';
import { recordInstallment } from '@/lib/invoicePayment';
import { CASE_STUDIES } from '@/app/work/caseStudies';
import { normalizeCaseStudy } from '@/lib/caseStudyNormalize';
import { nextInvoiceNumberFor, generateDueInvoices, markOverdueInvoices } from '@/lib/invoiceHelpers';
import { decryptSecret, encryptSecret, vaultKeyReady } from '@/lib/credentialCrypto';
import { collectImagePaths, loadProposalById, signImageUrls } from '@/lib/proposalRepo';
import { notifyPortalClient } from '@/lib/clientNotify';
import { normalizePhone } from '@/lib/phone';
import { resolveSiteOrigin } from '@/lib/proposalUrls';
import { DOC_BUCKET, docRef, isDocPath, removeDoc, signDocs } from '@/lib/clientDocs';
import { fileComments, makeFilePreview } from '@/lib/draftFiles';
import { canPreview } from '@/lib/watermark';

import { createPortalInvoice } from '@/lib/invoiceCreate';
import {
  ADMIN_ROLE, MIN_PASSCODE_LENGTH, adminFromToken, bearerToken, checkAdminAccess, forgetPasscodeMode,
  forgetVerifiedPasscodes, hashPasscode, passcodeFailure, passcodeRetired,
} from '@/lib/adminAuth';
import {
  ReminderError,
  previewReminder,
  reminderTargetSchema,
  sendReminder,
  sendReminderSchema,
} from '@/lib/reminders';

const SITE_URL = (process.env.NEXT_PUBLIC_SITE_URL ?? 'https://thrivecreativestudios.org').replace(/\/$/, '');

const PORTAL_URL = `${SITE_URL}/portal/dashboard`;

/**
 * Portal update: always emailed, and texted too when `sms` is given and the
 * client has opted in. Fire-and-forget — never blocks the admin action.
 */
function notifyClient(
  admin: ReturnType<typeof getAdmin>,
  clientId: string,
  subject: string,
  headline: string,
  detail: string,
  opts: { sms?: string; path?: string; ctaLabel?: string } = {},
) {
  // after() keeps the function alive until the email and text are out,
  // without making the admin wait on them.
  after(() =>
    notifyPortalClient(admin, clientId, {
      subject,
      headline,
      detail,
      ctaUrl: opts.path ? `${SITE_URL}${opts.path}` : PORTAL_URL,
      ctaLabel: opts.ctaLabel ?? 'View Portal',
      sms: opts.sms ?? null,
    }),
  );
}

async function logActivity(
  admin: ReturnType<typeof getAdmin>,
  clientId: string,
  text: string,
  dotColor: string,
  projectName?: string | null,
) {
  const row: Record<string, unknown> = { client_id: clientId, text, dot_color: dotColor };
  if (projectName) row.project_name = projectName;
  await admin.from('portal_activity').insert(row);
}

function getAdmin() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL!;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY!;
  if (!url || !key) throw new Error('Missing Supabase env vars');
  return createClient(url, key, { auth: { persistSession: false } });
}

function err(msg: string, status = 400) {
  return NextResponse.json({ error: msg }, { status });
}

/** Whether the sign-in screen should still offer the passcode. Public. */
export async function GET() {
  let admin: ReturnType<typeof getAdmin>;
  try { admin = getAdmin(); } catch { return err('Server misconfiguration', 500); }
  return NextResponse.json({ passcode: !(await passcodeRetired(admin)) }, { headers: { 'Cache-Control': 'no-store' } });
}

/** Admin accounts: Supabase users carrying the admin role. */
async function adminAccounts(admin: ReturnType<typeof getAdmin>) {
  const { data } = await admin.auth.admin.listUsers({ perPage: 1000 });
  const admins = (data?.users ?? []).filter((u) => u.app_metadata?.role === ADMIN_ROLE);
  // listUsers doesn't carry MFA factors, so ask for each admin's.
  return Promise.all(admins.map(async (u) => {
    const { data: f } = await admin.auth.admin.mfa.listFactors({ userId: u.id });
    return {
      id: u.id,
      email: u.email ?? '',
      authenticator: (f?.factors ?? []).some((x) => x.status === 'verified'),
      last_sign_in_at: u.last_sign_in_at ?? null,
    };
  }));
}

export async function POST(req: NextRequest) {
  let admin: ReturnType<typeof getAdmin>;
  try { admin = getAdmin(); } catch { return err('Server misconfiguration', 500); }

  const check = await checkAdminAccess(admin, req);
  if (check !== 'ok') return passcodeFailure(check);

  let body: Record<string, unknown>;
  try { body = await req.json(); } catch { return err('Invalid JSON'); }

  const { action, ...params } = body as { action: string; [key: string]: unknown };

  try {
    switch (action) {

      case 'verify':
        return NextResponse.json({ ok: true });

      // ── Security: admin accounts in place of the passcode ──
      case 'security_status': {
        const signedInAs = await adminFromToken(admin, bearerToken(req));
        return NextResponse.json({
          ok: true,
          data: {
            passcodeOn: !(await passcodeRetired(admin)),
            accounts: await adminAccounts(admin),
            signedInAs: signedInAs?.email ?? null,
          },
        });
      }

      case 'create_admin_account': {
        const { email, password } = params as { email?: string; password?: string };
        const cleanEmail = (email ?? '').trim().toLowerCase();
        if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(cleanEmail)) return err('Enter a valid email');
        if (!password || password.length < MIN_PASSCODE_LENGTH) return err(`Password must be at least ${MIN_PASSCODE_LENGTH} characters`);
        const { data: list } = await admin.auth.admin.listUsers({ perPage: 1000 });
        const existing = list?.users.find((u) => u.email?.toLowerCase() === cleanEmail);
        if (existing) {
          // A client's portal login can't double as the admin account.
          const { data: client } = await admin.from('portal_clients').select('id').eq('id', existing.id).maybeSingle();
          if (client) return err('That email is a client portal login. Use a different email for admin.');
          const { error } = await admin.auth.admin.updateUserById(existing.id, {
            password, email_confirm: true, app_metadata: { ...existing.app_metadata, role: ADMIN_ROLE },
          });
          if (error) return err('Could not update that account');
        } else {
          const { error } = await admin.auth.admin.createUser({
            email: cleanEmail, password, email_confirm: true, app_metadata: { role: ADMIN_ROLE },
          });
          if (error) return err('Could not create the account');
        }
        return NextResponse.json({ ok: true });
      }

      case 'retire_passcode': {
        // Only from a working account with the authenticator, so turning the
        // passcode off can never lock the last way in.
        if (!(await adminFromToken(admin, bearerToken(req)))) {
          return err('Sign in with your admin account and authenticator first', 403);
        }
        const { error } = await admin.from('admin_config')
          .upsert({ key: 'passcode_retired', value: 'true', updated_at: new Date().toISOString() }, { onConflict: 'key' });
        if (error) return err('Could not turn the passcode off');
        forgetPasscodeMode();
        forgetVerifiedPasscodes();
        return NextResponse.json({ ok: true });
      }

      case 'change_passcode': {
        const { new_passcode } = params as Record<string, string>;
        if (!new_passcode || new_passcode.length < MIN_PASSCODE_LENGTH) {
          return err(`Passcode must be at least ${MIN_PASSCODE_LENGTH} characters`);
        }
        const { error } = await admin.from('admin_config')
          .update({ value: await hashPasscode(new_passcode), updated_at: new Date().toISOString() })
          .eq('key', 'passcode');
        if (error) return err('Could not save the new passcode');
        forgetVerifiedPasscodes();
        return NextResponse.json({ ok: true });
      }

      case 'list_clients': {
        const { data, error } = await admin.from('portal_clients').select('*').order('created_at', { ascending: false });
        if (error) return err(error.message);
        return NextResponse.json({ ok: true, data });
      }

      case 'get_client_data': {
        const clientId = params.clientId as string;
        // Refresh overdue status so the admin view is always accurate without waiting for cron.
        await markOverdueInvoices(admin);
        const [authUser, profile, projects, requests, invoices, files, milestones, onboarding, activity, proposals, subscriptions, credentials, reminders, estimates] = await Promise.all([
          admin.auth.admin.getUserById(clientId),
          admin.from('portal_clients').select('*').eq('id', clientId).single(),
          admin.from('portal_projects').select('*').eq('client_id', clientId).order('created_at', { ascending: false }),
          admin.from('portal_requests').select('*').eq('client_id', clientId).order('created_at', { ascending: false }),
          admin.from('portal_invoices').select('*').eq('client_id', clientId).order('created_at', { ascending: false }),
          admin.from('portal_files').select('*').eq('client_id', clientId).order('created_at', { ascending: false }),
          admin.from('portal_milestones').select('*').eq('client_id', clientId).order('due_date', { ascending: true }),
          admin.from('portal_onboarding_steps').select('*').eq('client_id', clientId).order('step_number', { ascending: true }),
          // Deep enough that the Profile tab reads as a full history, not a recent-8 teaser.
          admin.from('portal_activity').select('*').eq('client_id', clientId).order('created_at', { ascending: false }).limit(250),
          admin.from('portal_proposals').select('*').eq('client_id', clientId).order('created_at', { ascending: false }),
          admin.from('portal_invoice_subscriptions').select('*').eq('client_id', clientId).order('created_at', { ascending: false }),
          // Secrets stay on the server — only the metadata travels to the admin UI.
          admin.from('portal_credentials')
            .select('id, project_id, label, category, site_url, username, secret_encrypted, notes_encrypted, last_viewed_at, last_viewed_by, created_at, updated_at')
            .eq('client_id', clientId).order('created_at', { ascending: false }),
          admin.from('client_reminders')
            .select('id, target_type, target_id, email_status, sms_status, created_at')
            .eq('portal_client_id', clientId).or('email_status.eq.sent,sms_status.eq.sent')
            .order('created_at', { ascending: false }).limit(200),
          // Their estimates (filed under a project by deal or title), newest first.
          admin.from('estimates').select('*').eq('portal_client_id', clientId).order('created_at', { ascending: false }),
        ]);
        return NextResponse.json({
          ok: true,
          data: {
            profile: profile.data ? {
              ...profile.data,
              email: authUser.data.user?.email ?? null,
              // The onboarding walkthrough: will they see it next time, and did they finish it?
              welcome_on: needsWelcome(authUser.data.user),
              welcome_done_at: welcomeDoneAt(authUser.data.user),
            } : null,
            projects: projects.data ?? [],
            requests: requests.data ?? [],
            invoices: invoices.data ?? [],
            estimates: (estimates.data ?? []).map((e) => ({
              id: e.id, estimate_number: e.estimate_number, title: e.title, status: e.status, total_cents: e.total_cents,
              issue_date: e.issue_date, crm_deal_id: e.crm_deal_id ?? null, sent_to: e.sent_to ?? null,
              accepted_at: e.accepted_at ?? null, decline_reason: e.decline_reason ?? null,
            })),
            // Drafts / locked finals (073) also carry a link to the client's watermarked preview.
            files: await (async () => {
              // Drafts' likes and comments from the client (074).
              const comments = await fileComments(admin, clientId);
              return signDocs(admin, (files.data ?? []).map((f) => ({ ...f, preview_url: f.preview_path ? docRef(f.preview_path) : null, comments: comments.filter((c) => c.file_id === f.id) })), ['file_url', 'preview_url']);
            })(),
            milestones: milestones.data ?? [],
            onboarding: onboarding.data ?? [],
            activity: activity.data ?? [],
            proposals: await signDocs(admin, proposals.data, ['file_url', 'signed_file_url']),
            subscriptions: subscriptions.data ?? [],
            autopay: await autopayFor(admin, clientId),
            reminders: reminders.data ?? [],
            credentials: (credentials.data ?? []).map((c) => ({
              id: c.id,
              project_id: c.project_id,
              label: c.label,
              category: c.category,
              site_url: c.site_url,
              username: c.username,
              has_secret: !!c.secret_encrypted,
              has_notes: !!c.notes_encrypted,
              last_viewed_at: c.last_viewed_at,
              last_viewed_by: c.last_viewed_by,
              created_at: c.created_at,
              updated_at: c.updated_at,
            })),
          },
        });
      }

      case 'remove_demo_data': {
        const { clientId } = params as { clientId: string };
        if (!clientId) return err('clientId is required');
        // Server-side guard: only allow for the demo account
        const { data: authData } = await admin.auth.admin.getUserById(clientId);
        if (authData.user?.email !== 'lauren@thrivecreativestudios.org') {
          return err('Not authorized', 403);
        }
        await Promise.all([
          admin.from('portal_projects').delete().eq('client_id', clientId),
          admin.from('portal_invoices').delete().eq('client_id', clientId),
          admin.from('portal_requests').delete().eq('client_id', clientId),
          admin.from('portal_files').delete().eq('client_id', clientId),
          admin.from('portal_milestones').delete().eq('client_id', clientId),
          admin.from('portal_onboarding_steps').delete().eq('client_id', clientId),
          admin.from('portal_activity').delete().eq('client_id', clientId),
        ]);
        return NextResponse.json({ ok: true });
      }

      case 'update_profile': {
        const { clientId, full_name, company_name, initials, email, phone, sms_opt_in, billing_address } = params as Record<string, string> & { sms_opt_in?: boolean };
        const profile: Record<string, unknown> = { full_name, company_name, initials };
        if (typeof billing_address === 'string') profile.billing_address = billing_address.trim().slice(0, 500) || null;
        if (phone !== undefined) {
          const normalized = normalizePhone(phone);
          if (phone.trim() && !normalized) return err('Enter a valid mobile number, e.g. (555) 123-4567');
          profile.phone = normalized;
          // No number, nothing to consent to.
          if (!normalized) profile.sms_opt_in = false;
        }
        if (sms_opt_in !== undefined && profile.sms_opt_in === undefined) profile.sms_opt_in = Boolean(sms_opt_in);
        if (email) {
          const { error: emailErr } = await admin.auth.admin.updateUserById(clientId, { email });
          if (emailErr) return err(emailErr.message);
        }
        let { error } = await admin.from('portal_clients').update(profile).eq('id', clientId);
        // Before 071 there's no billing_address: save the rest.
        if (error && /billing_address/.test(error.message)) { delete profile.billing_address; ({ error } = await admin.from('portal_clients').update(profile).eq('id', clientId)); }
        if (error) return err(error.message);
        // And on their CRM contact (072), so both read the same.
        if (profile.billing_address !== undefined) {
          const { error: syncErr } = await admin.from('crm_contacts').update({ billing_address: profile.billing_address }).eq('portal_client_id', clientId);
          if (syncErr && !/billing_address/.test(syncErr.message)) console.error('[admin] billing address not copied to the contact', syncErr.message);
        }
        return NextResponse.json({ ok: true });
      }

      case 'create_client': {
        const { email, full_name, company_name } = params as Record<string, string>;
        const initials = (full_name ?? email).split(' ').map((w: string) => w[0]).join('').slice(0, 2).toUpperCase();
        const { data: newUser, error: createErr } = await admin.auth.admin.createUser({ email, email_confirm: true, user_metadata: { portal_welcome: 'pending' } });
        if (createErr) return err(createErr.message);
        const { error: insertErr } = await admin.from('portal_clients').insert({ id: newUser.user.id, full_name, company_name, initials, role: 'client' });
        if (insertErr) return err(insertErr.message);
        return NextResponse.json({ ok: true, data: { id: newUser.user.id } });
      }

      // The onboarding walkthrough switch on the Client tab.
      case 'set_welcome': {
        const { clientId, on } = params as { clientId?: string; on?: boolean };
        if (!clientId || typeof on !== 'boolean') return err('Missing client');
        const { data: found, error: getErr } = await admin.auth.admin.getUserById(clientId);
        if (getErr || !found.user) return err('Client not found');
        const { error } = await admin.auth.admin.updateUserById(clientId, {
          user_metadata: { ...(found.user.user_metadata ?? {}), portal_welcome: on ? 'pending' : 'off' },
        });
        if (error) return err(error.message);
        return NextResponse.json({ ok: true });
      }

      case 'reset_welcome': {
        // Show the portal's step-by-step welcome again on their next visit (src/lib/portalWelcome.ts).
        const { clientId } = params as Record<string, string>;
        const { data: found, error: getErr } = await admin.auth.admin.getUserById(clientId);
        if (getErr || !found.user) return err('Client not found');
        const { error } = await admin.auth.admin.updateUserById(clientId, {
          user_metadata: { ...(found.user.user_metadata ?? {}), portal_welcome: 'pending' },
        });
        if (error) return err(error.message);
        return NextResponse.json({ ok: true });
      }

      case 'delete_client': {
        const { clientId } = params as Record<string, string>;
        await admin.from('portal_clients').delete().eq('id', clientId);
        const { error } = await admin.auth.admin.deleteUser(clientId);
        if (error) return err(error.message);
        return NextResponse.json({ ok: true });
      }

      case 'add_project': {
        const { clientId, name, status, progress, color } = params as Record<string, unknown>;
        const { data, error } = await admin.from('portal_projects').insert({ client_id: clientId, name, status, progress: Number(progress), color }).select().single();
        if (error) return err(error.message);
        return NextResponse.json({ ok: true, data });
      }

      case 'update_project': {
        const { id, name, status, progress, stages } = params as Record<string, unknown>;
        const { data: prev } = await admin.from('portal_projects').select('client_id, name, status, progress, color').eq('id', id).single();
        // Save core fields first — this must succeed
        const { error } = await admin.from('portal_projects')
          .update({ name, status, progress: Number(progress) })
          .eq('id', id);
        if (error) return err(error.message);
        // Files, milestones, requests, invoices, recurring invoices and activity are filed by
        // the project's name: a rename takes them along, so nothing drops off the project.
        if (prev && typeof name === 'string' && name.trim() && name !== prev.name) {
          await Promise.all(['portal_files', 'portal_milestones', 'portal_requests', 'portal_invoices', 'portal_activity', 'portal_invoice_subscriptions'].map((t) =>
            admin.from(t).update({ project_name: name }).eq('client_id', prev.client_id).eq('project_name', prev.name)
              .then(({ error: e }) => { if (e) console.error(`[update_project] rename ${t}`, e.message); })));
        }
        // Save stages separately — ignore failures (column may not exist yet)
        if (stages !== undefined) {
          await admin.from('portal_projects').update({ stages }).eq('id', id);
        }
        // 100% or the Completed stage: it's finished (Projects → Finished).
        await markCompletion(admin, String(id));
        if (prev) {
          const statusChanged = prev.status !== status;
          const progressChanged = prev.progress !== Number(progress);
          if (statusChanged || progressChanged) {
            const label = statusChanged
              ? `Project "${name}" moved to ${String(status).replace('_', ' ')}`
              : `Project "${name}" progress updated to ${progress}%`;
            logActivity(admin, prev.client_id, label, prev.color ?? '#808080', String(name));
          }
        }
        return NextResponse.json({ ok: true });
      }

      case 'archive_project': {
        // Archiving archives it everywhere (deal, recurring invoices, lists, OneDrive); Restore undoes it.
        const { id, archived } = params as { id: string; archived: boolean };
        try {
          const data = archived ? await archiveProject(admin, id) : await restoreProject(admin, id);
          return NextResponse.json({ ok: true, data });
        } catch (e) {
          return err(e instanceof Error ? e.message : 'Could not archive it');
        }
      }

      case 'delete_project': {
        // Everything filed under it goes too (paid invoices stay as records).
        try {
          return NextResponse.json({ ok: true, data: await deleteProject(admin, String(params.id)) });
        } catch (e) {
          return err(e instanceof Error ? e.message : 'Could not delete it');
        }
      }

      case 'add_invoice': {
        const made = await createPortalInvoice(admin, params as Record<string, unknown>);
        if (!made.ok) return err(made.error);
        after(() => notifyPortalClient(admin, made.clientId, made.notice));
        return NextResponse.json({ ok: true, data: made.invoice });
      }

      case 'update_invoice': {
        const { id, status, invoice_number, project_name, amount_cents, due_date, subscription_id } = params as Record<string, unknown>;
        const update: Record<string, unknown> = {};
        if (subscription_id !== undefined) update.subscription_id = subscription_id || null;
        if (status         !== undefined) update.status         = status;
        if (invoice_number !== undefined) update.invoice_number = invoice_number;
        if (project_name   !== undefined) update.project_name   = project_name;
        if (amount_cents   !== undefined) update.amount_cents   = Number(amount_cents);
        if (due_date       !== undefined) update.due_date       = due_date;
        // Marked paid by hand (cash, Zelle, check): a receipt goes out, once — only if it wasn't paid before.
        const { data: before } = status === 'paid'
          ? await admin.from('portal_invoices').select('status, deposit_cents, deposit_paid_at').eq('id', id).maybeSingle()
          : { data: null };
        const { error } = await admin.from('portal_invoices').update(update).eq('id', id);
        if (error) return err(error.message);
        // Marked paid: its lines start the project's checklist if it has none.
        if (status === 'paid') await projectChecklistFromInvoice(admin, id as string).catch(() => undefined);
        if (status === 'paid' && before && before.status !== 'paid') {
          const part = before.deposit_cents && before.deposit_paid_at ? 'balance' : 'full';
          after(() => sendPaymentReceipt(admin, id as string, part, 'recorded').then((r) => { if (!r.ok) console.error('[receipt]', r.error); }));
        }
        return NextResponse.json({ ok: true });
      }

      // Turn on the rest of a deposit invoice: payable now, due by due_date.
      case 'open_balance': {
        const { id, due_date } = params as { id?: string; due_date?: string };
        if (!id || !due_date || !/^\d{4}-\d{2}-\d{2}$/.test(due_date)) return err('Pick a due date for the balance');
        const { data: inv } = await admin.from('portal_invoices')
          .select('id, client_id, invoice_number, project_name, amount_cents, deposit_cents, deposit_paid_at, balance_open, status').eq('id', id).maybeSingle();
        if (!inv) return err('Invoice not found');
        if (inv.status === 'paid') return err('That invoice is already paid');
        if (!inv.deposit_cents) return err('That invoice has no deposit');
        if (inv.balance_open) return err('The balance is already open');
        const { error } = await admin.from('portal_invoices').update({ balance_open: true, due_date, status: 'due' }).eq('id', id);
        if (error) return err(error.message);
        const balance = ((inv.amount_cents - inv.deposit_cents) / 100).toLocaleString('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: 0 });
        const by = new Date(`${due_date}T12:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
        logActivity(admin, inv.client_id, `Invoice ${inv.invoice_number}: balance of ${balance} is ready to pay, due ${by}`, '#1e3add', inv.project_name);
        notifyClient(
          admin, inv.client_id,
          `Invoice ${inv.invoice_number} — ${balance} balance due ${by}`,
          `The rest of your invoice is ready to pay.`,
          [inv.project_name && `Project: ${inv.project_name}`, `Balance: ${balance} due ${by}`].filter(Boolean).join('\n'),
          { sms: `the balance on invoice ${inv.invoice_number} (${balance}) is ready, due ${by}. Pay here:`, path: '/portal/invoices', ctaLabel: 'Pay the balance' },
        );
        return NextResponse.json({ ok: true });
      }

      // A deposit paid some other way (cash, Zelle, check).
      case 'mark_deposit_paid': {
        const { id } = params as { id?: string };
        if (!id) return err('Missing invoice');
        const { data: marked, error } = await admin.from('portal_invoices').update({ deposit_paid_at: new Date().toISOString() })
          .eq('id', id).not('deposit_cents', 'is', null).is('deposit_paid_at', null).select('id');
        if (error) return err(error.message);
        await projectChecklistFromInvoice(admin, id).catch(() => undefined);
        // A receipt for the deposit, once.
        if (marked?.length) after(() => sendPaymentReceipt(admin, id, 'deposit', 'recorded').then((r) => { if (!r.ok) console.error('[receipt]', r.error); }));
        return NextResponse.json({ ok: true });
      }

      // Pay over time (069): the next payment on the plan, paid some other way.
      case 'mark_next_payment_paid': {
        const { id } = params as { id?: string };
        if (!id) return err('Missing invoice');
        const { data: inv } = await admin.from('portal_invoices').select('*').eq('id', id).maybeSingle();
        if (!inv) return err('Invoice not found');
        const due = dueNow(inv);
        if (due.kind !== 'pay' || !due.of) return err('Nothing on a payment plan is due on this invoice');
        if (due.index === 0) {
          const { data: marked, error } = await admin.from('portal_invoices').update({ deposit_paid_at: new Date().toISOString() })
            .eq('id', id).is('deposit_paid_at', null).select('id');
          if (error) return err(error.message);
          await projectChecklistFromInvoice(admin, id).catch(() => undefined);
          if (marked?.length) after(() => sendPaymentReceipt(admin, id, 'deposit', 'recorded', 0).then((r) => { if (!r.ok) console.error('[receipt]', r.error); }));
          return NextResponse.json({ ok: true });
        }
        const recorded = await recordInstallment(admin, id, planFor(inv)!, due.index!, null);
        if (!recorded.ok) return err('Could not record that payment');
        if (recorded.fresh) after(() => sendPaymentReceipt(admin, id, 'installment', 'recorded', due.index).then((r) => { if (!r.ok) console.error('[receipt]', r.error); }));
        return NextResponse.json({ ok: true });
      }

      // A client declined it in the portal (058): payable and answerable again.
      case 'reopen_invoice': {
        const { error } = await admin.from('portal_invoices').update({ declined_at: null, decline_reason: null, accepted_at: null, accepted_by: null }).eq('id', params.id);
        if (error) return err(error.message);
        return NextResponse.json({ ok: true });
      }

      case 'delete_invoice': {
        const { error } = await admin.from('portal_invoices').delete().eq('id', params.id);
        if (error) return err(error.message);
        return NextResponse.json({ ok: true });
      }

      // The proposal-builder recipient for a portal client, created if they have
      // none, so "New proposal" on a project opens the builder with them chosen.
      case 'proposal_recipient': {
        const { clientId } = params as { clientId: string };
        if (!clientId) return err('Missing client');
        const result = await recipientForPortalClient(admin, clientId);
        if ('error' in result) return err(result.error);
        return NextResponse.json({ ok: true, data: { id: result.id } });
      }

      case 'next_invoice_number': {
        const { clientId, invoice_prefix } = params as { clientId: string; invoice_prefix?: string };
        const number = await nextInvoiceNumberFor(admin, clientId, invoice_prefix || 'INV');
        return NextResponse.json({ ok: true, data: { invoice_number: number } });
      }

      case 'add_subscription': {
        const { clientId, project_name, invoice_prefix, amount_cents, day_of_month, next_due_date, notes, interval_count, interval_unit } = params as Record<string, unknown>;
        const unit  = (interval_unit as string) || 'month';
        const count = Math.min(Math.max(Number(interval_count) || 1, 1), 24);
        const { data, error } = await admin.from('portal_invoice_subscriptions').insert({
          client_id:      clientId,
          project_name:   (project_name as string) ?? '',
          invoice_prefix: (invoice_prefix as string) || 'INV',
          amount_cents:   Number(amount_cents),
          day_of_month:   Math.min(Math.max(Number(day_of_month) || 1, 1), 28),
          next_due_date:  next_due_date as string,
          notes:          (notes as string) ?? null,
          status:         'active',
          interval_unit:  ['week','month','year'].includes(unit) ? unit : 'month',
          interval_count: count,
        }).select().single();
        if (error) return err(error.message);
        return NextResponse.json({ ok: true, data });
      }

      case 'update_subscription': {
        const { id, status, project_name, invoice_prefix, amount_cents, day_of_month, next_due_date, notes, interval_count, interval_unit } = params as Record<string, unknown>;
        const update: Record<string, unknown> = {};
        if (status         !== undefined) update.status         = status;
        if (project_name   !== undefined) update.project_name   = project_name;
        if (invoice_prefix !== undefined) update.invoice_prefix = invoice_prefix || 'INV';
        if (amount_cents   !== undefined) update.amount_cents   = Number(amount_cents);
        if (day_of_month   !== undefined) update.day_of_month   = Math.min(Math.max(Number(day_of_month) || 1, 1), 28);
        if (next_due_date  !== undefined) update.next_due_date  = next_due_date;
        if (notes          !== undefined) update.notes          = notes;
        if (interval_unit  !== undefined) update.interval_unit  = ['week','month','year'].includes(interval_unit as string) ? interval_unit : 'month';
        if (interval_count !== undefined) update.interval_count = Math.min(Math.max(Number(interval_count) || 1, 1), 24);
        const { error } = await admin.from('portal_invoice_subscriptions').update(update).eq('id', id);
        if (error) return err(error.message);
        return NextResponse.json({ ok: true });
      }

      // Automatic payments on a schedule (104).
      case 'autopay_offer': {
        const r = await offerAutopay(admin, String(params.id ?? ''));
        return r.ok ? NextResponse.json({ ok: true }) : err(r.error);
      }
      case 'autopay_stop': {
        const r = await stopAutopay(admin, { subscriptionId: String(params.id ?? '') }, 'admin');
        return r.ok ? NextResponse.json({ ok: true }) : err(r.error);
      }
      case 'set_subscription_amount': {
        const r = await setScheduleAmount(admin, String(params.id ?? ''), Number(params.amount_cents));
        return r.ok ? NextResponse.json({ ok: true, data: { asked: r.asked } }) : err(r.error);
      }

      case 'delete_subscription': {
        const { error } = await admin.from('portal_invoice_subscriptions').delete().eq('id', params.id);
        if (error) return err(error.message);
        return NextResponse.json({ ok: true });
      }

      case 'generate_due_invoices': {
        const result = await generateDueInvoices(admin);
        return NextResponse.json(result);
      }

      case 'add_request': {
        const { clientId, title, type, status, priority, project_name } = params as Record<string, unknown>;
        const row: Record<string, unknown> = { client_id: clientId, title, type, status, priority };
        if (project_name) row.project_name = project_name;
        const { data, error } = await admin.from('portal_requests').insert(row).select().single();
        if (error) return err(error.message);
        return NextResponse.json({ ok: true, data });
      }

      case 'assign_request': {
        // Files a client's brain-dumped request under a project (or back to the inbox).
        const { id, project_name } = params as { id: string; project_name?: string };
        if (!id) return err('id is required');
        const { data: request } = await admin
          .from('portal_requests').select('client_id, title').eq('id', id).single();
        if (!request) return err('Request not found', 404);
        const { error } = await admin
          .from('portal_requests').update({ project_name: project_name || null }).eq('id', id);
        if (error) return err(error.message);
        if (project_name) {
          logActivity(admin, request.client_id, `Your brain dump "${request.title}" is now part of ${project_name}`, '#1e3add', project_name);
        }
        return NextResponse.json({ ok: true });
      }

      case 'delete_request': {
        const { error } = await admin.from('portal_requests').delete().eq('id', params.id);
        if (error) return err(error.message);
        return NextResponse.json({ ok: true });
      }

      case 'add_file': {
        const { clientId, name, project_name, file_url } = params as Record<string, unknown>;
        const { data, error } = await admin.from('portal_files').insert({ client_id: clientId, name, project_name, file_url }).select().single();
        if (error) return err(error.message);
        return NextResponse.json({ ok: true, data });
      }

      case 'upload_file': {
        const { clientId, name, projectName, path } = params as Record<string, string>;
        // Draft or final (073); a final copy can stay locked until an invoice is paid.
        const stage = params.stage === 'draft' ? 'draft' : 'final';
        const unlockInvoiceId = stage === 'final' && typeof params.unlockInvoiceId === 'string' && params.unlockInvoiceId ? params.unlockInvoiceId : null;
        if (!clientId || !name || !path) return err('clientId, name, and path are required');
        if (!isDocPath(path)) return err('Unexpected file location');
        if (stage === 'draft' && !canPreview(name)) {
          await admin.storage.from(DOC_BUCKET).remove([path]);
          return err('Drafts need an image (PNG, JPG, WebP or SVG) so they can be watermarked. Export the page or artboard as a PNG.');
        }
        const locked = stage === 'draft' || Boolean(unlockInvoiceId);
        const row: Record<string, unknown> = { client_id: clientId, name, project_name: projectName ?? '', file_url: docRef(path) };
        if (locked) { row.stage = stage; row.unlock_invoice_id = unlockInvoiceId; }
        const { data, error: insertErr } = await admin.from('portal_files').insert(row).select().single();
        if (insertErr) {
          // Before 073 a locked file would go out unlocked — refuse instead.
          if (locked && /stage|unlock_invoice_id|preview_path/.test(insertErr.message)) {
            await admin.storage.from(DOC_BUCKET).remove([path]);
            return err('Run migration 073 in Supabase to send drafts and locked files.');
          }
          return err(insertErr.message);
        }
        if (locked) {
          const made = await makeFilePreview(admin, data.id);
          if (!made.ok) {
            await admin.from('portal_files').delete().eq('id', data.id);
            await admin.storage.from(DOC_BUCKET).remove([path]);
            return err(made.error);
          }
        }
        const what = stage === 'draft' ? 'draft' : 'file';
        logActivity(admin, clientId, stage === 'draft' ? `New draft to review: ${name}` : `New file delivered: ${name}`, '#fd6100', projectName || null);
        notifyClient(
          admin, clientId,
          stage === 'draft' ? 'A new draft is ready for your review' : 'A new file has been delivered to your portal',
          stage === 'draft' ? `A new draft is ready for you to review: ${name}` : `A new file is ready for you: ${name}`,
          [projectName ? `Project: ${projectName}` : '', unlockInvoiceId ? 'You can preview it now; it downloads once the invoice is paid.' : ''].filter(Boolean).join('\n'),
          { sms: `a new ${what} is ready for you: ${name}.`, path: '/portal/files' },
        );
        return NextResponse.json({ ok: true, data });
      }

      case 'set_file_stage': {
        // Change a file between draft and final, or lock / unlock a final copy (073).
        const id = String(params.id ?? '');
        const stage = params.stage === 'draft' ? 'draft' : 'final';
        const unlockInvoiceId = stage === 'final' && typeof params.unlockInvoiceId === 'string' && params.unlockInvoiceId ? params.unlockInvoiceId : null;
        const { data: file } = await admin.from('portal_files').select('id, client_id, name, project_name, stage').eq('id', id).maybeSingle();
        if (!file) return err('File not found');
        if (stage === 'draft' && !canPreview(file.name)) return err('Only images can be drafts (they need a watermarked preview).');
        const { error } = await admin.from('portal_files').update({ stage, unlock_invoice_id: unlockInvoiceId }).eq('id', id);
        if (error) return err(/stage|unlock_invoice_id/.test(error.message) ? 'Run migration 073 in Supabase first.' : error.message);
        // The preview says DRAFT or PREVIEW: remake it whenever it's locked.
        if (stage === 'draft' || unlockInvoiceId) {
          const made = await makeFilePreview(admin, id);
          if (!made.ok) return err(made.error);
        }
        if (file.stage === 'draft' && stage === 'final') {
          logActivity(admin, file.client_id, `Final version ready: ${file.name}`, '#0cf574', file.project_name || null);
          notifyClient(
            admin, file.client_id,
            'Your final file is ready',
            unlockInvoiceId ? `The final version of ${file.name} is ready` : `The final version of ${file.name} is ready to download`,
            unlockInvoiceId ? 'You can preview it now; it downloads once the invoice is paid.' : '',
            { sms: `the final version of ${file.name} is ready.`, path: '/portal/files' },
          );
        }
        return NextResponse.json({ ok: true });
      }

      case 'reply_file_comment': {
        // Lauren answers a client's comments on a draft (074); they're emailed.
        const fileId = String(params.fileId ?? '');
        const body = String(params.body ?? '').trim().slice(0, 2000);
        if (!body) return err('Write a reply first');
        const { data: file } = await admin.from('portal_files').select('id, client_id, name, project_name').eq('id', fileId).maybeSingle();
        if (!file) return err('File not found');
        const { error } = await admin.from('portal_file_comments').insert({ file_id: fileId, client_id: file.client_id, author: 'admin', body });
        if (error) return err(/portal_file_comments/.test(error.message) ? 'Run migration 074 in Supabase first.' : error.message);
        notifyClient(
          admin, file.client_id,
          `A reply about ${file.name}`,
          `I replied to your comments on ${file.name}`,
          `“${body}”`,
          { path: '/portal/files' },
        );
        return NextResponse.json({ ok: true });
      }

      case 'delete_file': {
        // The original and its watermarked preview go too.
        let found = await admin.from('portal_files').select('file_url, preview_path').eq('id', params.id).maybeSingle();
        if (found.error) found = await admin.from('portal_files').select('file_url').eq('id', params.id).maybeSingle();
        const { error } = await admin.from('portal_files').delete().eq('id', params.id);
        if (error) return err(error.message);
        const f = found.data as { file_url?: string; preview_path?: string | null } | null;
        if (f) {
          await removeDoc(admin, f.file_url);
          if (f.preview_path) await admin.storage.from(DOC_BUCKET).remove([f.preview_path]);
        }
        return NextResponse.json({ ok: true });
      }

      case 'add_milestone': {
        const { clientId, project_name, title, due_date, color } = params as Record<string, unknown>;
        const { data, error } = await admin.from('portal_milestones').insert({ client_id: clientId, project_name, title, due_date, color, completed: false }).select().single();
        if (error) return err(error.message);
        logActivity(admin, clientId as string, `New milestone added: ${title}`, color as string, project_name as string | null);
        return NextResponse.json({ ok: true, data });
      }

      case 'update_milestone': {
        const { id, title, due_date, completed } = params as Record<string, unknown>;
        const { error } = await admin.from('portal_milestones').update({ title, due_date, completed }).eq('id', id);
        if (error) return err(error.message);
        if (completed) {
          const { data: ms } = await admin.from('portal_milestones').select('client_id, project_name').eq('id', id).single();
          if (ms) logActivity(admin, ms.client_id, `Milestone completed: ${title}`, '#0cf574', ms.project_name ?? null);
        }
        return NextResponse.json({ ok: true });
      }

      case 'delete_milestone': {
        const { error } = await admin.from('portal_milestones').delete().eq('id', params.id);
        if (error) return err(error.message);
        return NextResponse.json({ ok: true });
      }

      case 'toggle_onboarding': {
        const { id, completed } = params as { id: string; completed: boolean };
        const { error } = await admin.from('portal_onboarding_steps').update({ completed }).eq('id', id);
        if (error) return err(error.message);
        return NextResponse.json({ ok: true });
      }

      case 'add_onboarding_step': {
        const { clientId, step_number, title, description, action_label, action_href } = params as Record<string, unknown>;
        const { data, error } = await admin.from('portal_onboarding_steps').insert({ client_id: clientId, step_number: Number(step_number), title, description, action_label: action_label || null, action_href: action_href || null, completed: false }).select().single();
        if (error) return err(error.message);
        return NextResponse.json({ ok: true, data });
      }

      case 'add_activity': {
        const { clientId, text, dot_color, project_name } = params as Record<string, unknown>;
        const row: Record<string, unknown> = { client_id: clientId, text, dot_color };
        if (project_name) row.project_name = project_name;
        const { data, error } = await admin.from('portal_activity').insert(row).select().single();
        if (error) return err(error.message);
        notifyClient(
          admin, clientId as string,
          'New update in your Thrive portal',
          String(text),
          project_name ? `Project: ${project_name}` : '',
        );
        return NextResponse.json({ ok: true, data });
      }

      // ── Portfolio (public case study) management ───────────────────────────

      case 'list_portfolio_projects': {
        const { data, error } = await admin.from('projects').select('*').order('title', { ascending: true });
        if (error) return err(error.message);
        return NextResponse.json({ ok: true, data });
      }

      case 'create_portfolio_project': {
        const { title, slug, category, category_label, year, tagline, overview, role,
                tools, problem, solution, results,
                project_notes, featured } = params as Record<string, unknown>;
        if (!title || !slug) return err('title and slug are required');
        const insertPayload: Record<string, unknown> = {
          title, slug, category, year, tagline, overview, role,
          tools: tools ?? [], problem, solution, results,
          project_notes, featured: featured ?? false, span: '1', order_index: 0,
        };
        if (category_label !== undefined && category_label !== null) insertPayload.category_label = category_label;
        const { data, error } = await admin.from('projects').insert(insertPayload).select().single();
        if (error) return err(error.message);
        return NextResponse.json({ ok: true, data });
      }

      case 'update_portfolio_project': {
        const { id, title, slug, category, category_label, year, tagline, overview, role,
                tools, problem, solution, results,
                project_notes, featured } = params as Record<string, unknown>;
        if (!id) return err('id is required');
        const updatePayload: Record<string, unknown> = {
          title, slug, category, year, tagline, overview, role,
          tools: tools ?? [], problem, solution, results,
          project_notes, featured: featured ?? false,
        };
        if (category_label !== undefined && category_label !== null) updatePayload.category_label = category_label;
        const { error } = await admin.from('projects').update(updatePayload).eq('id', id);
        if (error) return err(error.message);
        return NextResponse.json({ ok: true });
      }

      // Case study (migration 060): the database copy wins over the code file.
      case 'get_case_study': {
        const { slug } = params as { slug: string };
        if (!slug) return err('slug is required');
        const { data, error } = await admin.from('projects').select('case_study').eq('slug', slug).maybeSingle();
        const missingColumn = !!error && /case_study/.test(error.message);
        if (error && !missingColumn) return err(error.message);
        return NextResponse.json({
          ok: true,
          data: { saved: (data as { case_study?: unknown } | null)?.case_study ?? null, file: CASE_STUDIES[slug] ?? null, needsMigration: missingColumn },
        });
      }

      case 'save_case_study': {
        const { id, slug, case_study } = params as { id: string; slug: string; case_study: unknown };
        if (!id || !slug) return err('id and slug are required');
        let value: unknown = null;
        if (case_study) {
          const clean = normalizeCaseStudy(case_study, slug);
          if (!clean) return err('A case study needs at least a name (and a headline, unless it’s a photo gallery).');
          value = clean;
        }
        const { error } = await admin.from('projects').update({ case_study: value }).eq('id', id);
        if (error) {
          if (/case_study/.test(error.message)) return err('Run migration 060 (supabase/migrations/060_case_study_json.sql) in Supabase first.');
          return err(error.message);
        }
        revalidatePath(`/work/${slug}`);
        revalidatePath('/portfolio');
        return NextResponse.json({ ok: true, data: value });
      }

      case 'list_service_featured': {
        const { serviceSlug } = params as { serviceSlug: string };
        if (!serviceSlug) return err('serviceSlug is required');
        const { data, error } = await admin
          .from('service_featured_projects')
          .select('project_slug, display_order')
          .eq('service_slug', serviceSlug)
          .order('display_order', { ascending: true });
        if (error) return err(error.message);
        return NextResponse.json({ ok: true, data: data ?? [] });
      }

      case 'set_service_featured': {
        const { serviceSlug, projectSlugs } = params as { serviceSlug: string; projectSlugs: string[] };
        if (!serviceSlug) return err('serviceSlug is required');
        const { error: delError } = await admin
          .from('service_featured_projects')
          .delete()
          .eq('service_slug', serviceSlug);
        if (delError) return err(delError.message);
        if (projectSlugs && projectSlugs.length > 0) {
          const rows = projectSlugs.map((slug, i) => ({
            service_slug: serviceSlug,
            project_slug: slug,
            display_order: i,
          }));
          const { error: insError } = await admin
            .from('service_featured_projects')
            .insert(rows);
          if (insError) return err(insError.message);
        }
        return NextResponse.json({ ok: true });
      }

      case 'delete_portfolio_project': {
        const { id } = params as { id: string };
        if (!id) return err('id is required');
        const { error } = await admin.from('projects').delete().eq('id', id);
        if (error) return err(error.message);
        return NextResponse.json({ ok: true });
      }

      case 'create_upload_url': {
        const { path, upsert } = params as { path: string; upsert?: boolean };
        if (!path) return err('path is required');
        if (path.includes('..')) return err('Invalid path');
        // Client documents go to the private bucket; site media to the public one.
        const bucket = isDocPath(path) ? DOC_BUCKET : 'course-media';
        const { data, error } = await admin.storage
          .from(bucket)
          .createSignedUploadUrl(path, { upsert: upsert ?? false });
        if (error) return err(error.message);
        const publicUrl = bucket === 'course-media' ? admin.storage.from(bucket).getPublicUrl(path).data.publicUrl : undefined;
        return NextResponse.json({ ok: true, signedUrl: data.signedUrl, path: data.path, publicUrl });
      }

      case 'upload_project_cover': {
        const { slug, path } = params as Record<string, string>;
        if (!slug || !path) return err('slug and path are required');
        const { data: { publicUrl } } = admin.storage.from('course-media').getPublicUrl(path);
        return NextResponse.json({ ok: true, url: publicUrl });
      }

      case 'upload_gallery_image': {
        const { slug, filename, path } = params as Record<string, string>;
        if (!slug || !filename || !path) return err('slug, filename, and path are required');
        const { data: { publicUrl } } = admin.storage.from('course-media').getPublicUrl(path);
        return NextResponse.json({ ok: true, url: publicUrl });
      }

      case 'list_gallery_images': {
        const { slug } = params as { slug: string };
        if (!slug) return err('slug is required');
        const { data, error } = await admin.storage.from('course-media').list(`projects/${slug}/gallery`, { limit: 100 });
        if (error) return err(error.message);
        const images = (data ?? [])
          .filter((f) => f.name && !f.name.startsWith('.'))
          .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }))
          .map((f) => ({
            name: f.name,
            url: admin.storage.from('course-media').getPublicUrl(`projects/${slug}/gallery/${f.name}`).data.publicUrl,
          }));
        return NextResponse.json({ ok: true, data: images });
      }

      case 'upload_proposal': {
        const { clientId, projectId, name, path } = params as Record<string, string>;
        if (!clientId || !name || !path) return err('clientId, name, and path are required');
        if (!isDocPath(path)) return err('Unexpected file location');
        const row: Record<string, unknown> = { client_id: clientId, name, file_url: docRef(path), storage_path: path, status: 'pending' };
        if (projectId) row.project_id = projectId;
        const { data, error: insertErr } = await admin.from('portal_proposals').insert(row).select().single();
        if (insertErr) return err(insertErr.message);
        logActivity(admin, clientId, `Proposal ready for review: ${name}`, '#e40586', null);
        notifyClient(
          admin, clientId,
          'A proposal is ready for your review',
          `A proposal has been uploaded for you to review and sign: ${name}`,
          'Log in to your portal to download, sign, and return it.',
          { sms: `a proposal is ready for you to review and sign: ${name}.`, path: '/portal/files', ctaLabel: 'Review proposal' },
        );
        return NextResponse.json({ ok: true, data });
      }

      case 'upload_signed_proposal': {
        const { id, path } = params as { id: string; path: string };
        if (!id || !path) return err('id and path are required');
        const { data: proposal } = await admin.from('portal_proposals').select('client_id, name').eq('id', id).single();
        if (!proposal) return err('Proposal not found');
        if (!isDocPath(path)) return err('Unexpected file location');
        const { error } = await admin.from('portal_proposals')
          .update({ signed_file_url: docRef(path), signed_storage_path: path, status: 'signed' })
          .eq('id', id);
        if (error) return err(error.message);
        logActivity(admin, proposal.client_id, `Signed proposal ready to download: ${proposal.name}`, '#0cf574', null);
        notifyClient(
          admin, proposal.client_id,
          'Your signed proposal is ready',
          `The signed version of "${proposal.name}" is now available in your portal.`,
          'Log in to download your copy.',
          { sms: `your signed copy of "${proposal.name}" is ready to download.`, path: '/portal/files' },
        );
        return NextResponse.json({ ok: true });
      }

      case 'delete_proposal': {
        const { id } = params as { id: string };
        if (!id) return err('id is required');
        const { data: row } = await admin.from('portal_proposals').select('file_url, storage_path, signed_file_url, signed_storage_path').eq('id', id).single();
        if (row) {
          await removeDoc(admin, row.file_url, row.storage_path);
          await removeDoc(admin, row.signed_file_url, row.signed_storage_path);
        }
        const { error } = await admin.from('portal_proposals').delete().eq('id', id);
        if (error) return err(error.message);
        return NextResponse.json({ ok: true });
      }

      case 'set_proposal_status': {
        const { id, status } = params as { id: string; status: string };
        if (!id || !status) return err('id and status are required');
        const { error } = await admin.from('portal_proposals').update({ status }).eq('id', id);
        if (error) return err(error.message);
        return NextResponse.json({ ok: true });
      }

      // ---------------------------------------------------------- proposals

      case 'get_proposal': {
        const { id, slug } = params as { id?: string; slug?: string };
        let proposalId = id;

        if (!proposalId && slug) {
          const { data } = await admin.from('proposals').select('id').eq('slug', slug).maybeSingle();
          proposalId = data?.id;
        }
        if (!proposalId) return err('id or slug is required', 404);

        const proposal = await loadProposalById(admin, proposalId);
        if (!proposal) return err('Proposal not found', 404);
        // An earlier version kept by Amend (migration 068), shown read-only.
        const { version } = params as { version?: string };
        if (version) {
          const { data: v } = await admin.from('proposal_versions').select('revision, created_at, snapshot')
            .eq('id', version).eq('proposal_id', proposalId).maybeSingle();
          if (!v) return err('That version was not found', 404);
          const snap = v.snapshot as Partial<typeof proposal>;
          const blocks = snap.blocks ?? [];
          return NextResponse.json({ ok: true, data: {
            ...proposal, ...snap, blocks, lineItems: snap.lineItems ?? [],
            imageUrls: await signImageUrls(admin, collectImagePaths(blocks)),
            version: { revision: v.revision, replacedAt: v.created_at },
          } });
        }
        return NextResponse.json({ ok: true, data: proposal });
      }

      case 'list_proposals': {
        const { data, error } = await admin
          .from('proposals')
          .select('id, slug, title, status, proposal_date, total_cents, currency, updated_at, client_id')
          .order('updated_at', { ascending: false });
        if (error) return err(error.message);
        return NextResponse.json({ ok: true, data });
      }

      // ---------------------------------------------------------- reminders

      case 'reminder_preview': {
        const parsed = reminderTargetSchema.safeParse(params.target);
        if (!parsed.success) return err('Invalid reminder target');
        try {
          const data = await previewReminder(admin, parsed.data, resolveSiteOrigin(req));
          return NextResponse.json({ ok: true, data });
        } catch (e) {
          if (e instanceof ReminderError) return err(e.message);
          throw e;
        }
      }

      case 'send_reminder': {
        const parsed = sendReminderSchema.safeParse(params);
        if (!parsed.success) return err(parsed.error.issues[0]?.message ?? 'Invalid reminder');
        try {
          const data = await sendReminder(admin, parsed.data, resolveSiteOrigin(req));
          return NextResponse.json({ ok: true, data });
        } catch (e) {
          if (e instanceof ReminderError) return err(e.message);
          throw e;
        }
      }

      case 'reveal_credential': {
        const { id } = params as { id: string };
        if (!id) return err('id is required');
        if (!vaultKeyReady()) return err('PORTAL_CREDENTIALS_KEY is not set on the server.', 503);
        const { data: row } = await admin
          .from('portal_credentials')
          .select('label, secret_encrypted, notes_encrypted')
          .eq('id', id)
          .single();
        if (!row) return err('Credential not found', 404);
        // Stamp the view so the client can see when their login was last opened.
        await admin.from('portal_credentials')
          .update({ last_viewed_at: new Date().toISOString(), last_viewed_by: 'Thrive' })
          .eq('id', id);
        return NextResponse.json({
          ok: true,
          data: {
            secret: decryptSecret(row.secret_encrypted ?? ''),
            notes: decryptSecret(row.notes_encrypted ?? ''),
          },
        });
      }

      case 'save_credential': {
        // A login the client handed over some other way (text, call, email),
        // saved into their vault. Same encryption as the portal route; it shows
        // in the client's vault too. A blank password or notes on an edit
        // keeps what is stored.
        const { id, clientId, label, category, site_url, username, secret, notes, projectId } =
          params as Record<string, string | undefined>;
        if (!vaultKeyReady()) return err('PORTAL_CREDENTIALS_KEY is not set on the server.', 503);
        if (!clientId) return err('clientId is required');
        if (!label?.trim()) return err('A label is required');
        const categories = ['website_host', 'domain', 'cms', 'ftp', 'analytics', 'social', 'email', 'other'];
        let project_id: string | null = null;
        if (projectId) {
          const { data: proj } = await admin.from('portal_projects').select('id').eq('id', projectId).eq('client_id', clientId).maybeSingle();
          project_id = proj ? projectId : null;
        }
        const row: Record<string, unknown> = {
          label: label.trim().slice(0, 200),
          category: categories.includes(category ?? '') ? category : 'other',
          site_url: (site_url ?? '').trim().slice(0, 500),
          username: (username ?? '').trim().slice(0, 300),
          project_id,
          updated_at: new Date().toISOString(),
        };
        if (!id || secret) row.secret_encrypted = encryptSecret(secret ?? '');
        if (!id || notes) row.notes_encrypted = encryptSecret(notes ?? '');

        if (id) {
          const { data, error } = await admin.from('portal_credentials').update(row)
            .eq('id', id).eq('client_id', clientId).select('id').maybeSingle();
          if (error) return err(error.message);
          if (!data) return err('Credential not found', 404);
        } else {
          const { error } = await admin.from('portal_credentials').insert({ ...row, client_id: clientId });
          if (error) return err(error.message);
          await admin.from('portal_activity').insert({
            client_id: clientId,
            text: `Thrive saved access details to your secure vault: ${row.label}`,
            dot_color: '#1e3add',
          });
        }
        return NextResponse.json({ ok: true });
      }

      case 'delete_credential': {
        const { id } = params as { id: string };
        if (!id) return err('id is required');
        const { error } = await admin.from('portal_credentials').delete().eq('id', id);
        if (error) return err(error.message);
        return NextResponse.json({ ok: true });
      }

      case 'delete_gallery_image': {
        const { slug, filename } = params as Record<string, string>;
        if (!slug || !filename) return err('slug and filename are required');
        const { error } = await admin.storage.from('course-media').remove([`projects/${slug}/gallery/${filename}`]);
        if (error) return err(error.message);
        return NextResponse.json({ ok: true });
      }

      case 'upload_service_cover': {
        const { slug, path } = params as Record<string, string>;
        if (!slug || !path) return err('slug and path are required');
        const { data: { publicUrl } } = admin.storage.from('course-media').getPublicUrl(path);
        return NextResponse.json({ ok: true, url: publicUrl });
      }

      default:
        return err(`Unknown action: ${action}`);
    }
  } catch (e: unknown) {
    const msg = e instanceof Error ? e.message : 'Internal server error';
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
