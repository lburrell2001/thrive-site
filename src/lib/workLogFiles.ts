// Work log pictures and files (migration 092): stored in the private
// client-documents bucket at work-log/<client>/<project>/…, read through
// one-hour signed links made here (admin and portal routes alike).

import type { SupabaseClient } from '@supabase/supabase-js';
import { DOC_BUCKET } from './clientDocs';
import type { WorkLogAttachment, WorkLogEntry } from './workLog';

export const logFolder = (clientId: string, projectId: string) => `work-log/${clientId}/${projectId}/`;

/** Entries with a signed `url` on each file attachment. */
export async function signLogFiles<T extends Pick<WorkLogEntry, 'attachments'>>(db: SupabaseClient, entries: T[]): Promise<T[]> {
  const paths = entries.flatMap((e) => (e.attachments ?? []).flatMap((a) => (a.type === 'file' ? [a.path] : [])));
  if (!paths.length) return entries;
  const { data } = await db.storage.from(DOC_BUCKET).createSignedUrls(paths, 3600);
  const urls = new Map((data ?? []).map((d) => [d.path, d.signedUrl]));
  return entries.map((e) => ({
    ...e,
    attachments: (e.attachments ?? []).map((a): WorkLogAttachment => (a.type === 'file' ? { ...a, url: urls.get(a.path) ?? null } : a)),
  }));
}

export async function removeLogFiles(db: SupabaseClient, attachments: WorkLogAttachment[]): Promise<void> {
  const paths = attachments.flatMap((a) => (a.type === 'file' ? [a.path] : []));
  if (paths.length) await db.storage.from(DOC_BUCKET).remove(paths).then(() => undefined, () => undefined);
}
