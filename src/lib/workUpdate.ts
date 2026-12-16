// "Email the update" from a project's work log (migration 089): the shared
// entries not sent yet, by day with their hours, emailed to the client with a
// link to My Projects. Sent entries get sent_at so the next update starts
// where this one stopped.

import type { SupabaseClient } from '@supabase/supabase-js';
import { deliver, portalContact } from './clientNotify';
import { SITE_URL } from './seo';
import { byDay, dayLabel, hoursText, totalMinutes, type WorkLogEntry } from './workLog';

export async function sendWorkUpdate(
  db: SupabaseClient,
  projectId: string,
  opts: { note?: string | null } = {},
): Promise<{ ok: true; sent: number; to: string } | { ok: false; error: string }> {
  const { data: project } = await db.from('portal_projects').select('id, name, client_id').eq('id', projectId).maybeSingle();
  if (!project) return { ok: false, error: 'Project not found' };
  const { data: rows, error } = await db.from('project_work_log')
    .select('id, project_id, task_id, worked_on, minutes, description, shared, sent_at, created_at')
    .eq('project_id', projectId).eq('shared', true).is('sent_at', null);
  if (error) return { ok: false, error: /project_work_log/.test(error.message) ? 'Run migration 089 in Supabase first.' : error.message };
  const entries = (rows ?? []) as WorkLogEntry[];
  if (!entries.length) return { ok: false, error: 'Nothing new to send: every shared entry has gone out already.' };

  const contact = await portalContact(db, project.client_id);
  if (!contact?.email) return { ok: false, error: 'This client has no email on file' };

  const days = byDay(entries);
  const total = totalMinutes(entries);
  const detail = days.map((d) => [
    `${dayLabel(d.day)} · ${hoursText(d.minutes)}`,
    ...d.entries.map((e) => `• ${e.description} (${hoursText(e.minutes)})`),
  ].join('\n')).join('\n\n');

  const report = await deliver(db, contact, {
    subject: `What I worked on: ${project.name}`,
    eyebrow: 'Project update',
    headline: days.length === 1
      ? `Here’s what I did on ${project.name} on ${dayLabel(days[0].day)}: ${hoursText(total)}.`
      : `Here’s what I’ve done on ${project.name} since my last update: ${hoursText(total)} over ${days.length} days.`,
    detail: `${detail}\n\nYou can see the full log, with every day’s hours, under ${project.name} in My Projects.`,
    note: opts.note?.trim() || null,
    ctaUrl: `${SITE_URL}/portal/progress?project=${project.id}`,
    ctaLabel: 'See the work log',
    sms: null,
  }, { email: true, sms: false }, { fromInbox: true });

  if (report.email.status !== 'sent') return { ok: false, error: report.email.error ?? 'The email didn’t send' };

  const now = new Date().toISOString();
  await db.from('project_work_log').update({ sent_at: now }).in('id', entries.map((e) => e.id));
  await db.from('client_reminders').insert({
    target_type: 'work_update', target_id: project.id, portal_client_id: project.client_id,
    subject: `What I worked on: ${project.name}`, note: opts.note?.trim() || null,
    email_status: 'sent', email_to: report.email.to,
  }).then(() => undefined, () => undefined);
  await db.from('portal_activity').insert({
    client_id: project.client_id, project_name: project.name, dot_color: '#3943b7',
    text: `Work update sent: ${hoursText(total)}`,
  }).then(() => undefined, () => undefined);
  return { ok: true, sent: entries.length, to: report.email.to ?? contact.email };
}
