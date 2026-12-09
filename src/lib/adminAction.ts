// The admin gate for server actions. A server action is a public endpoint, so
// each one passes the caller's admin sign-in (adminHeaders()) and starts here:
// the same check as requireAdmin, before the service-role client is handed out.

import 'server-only';
import { headers } from 'next/headers';
import type { SupabaseClient } from '@supabase/supabase-js';
import { checkAdminAccess, serviceClient } from './adminAuth';

export type ActionResult<T> = { ok: true; data: T } | { ok: false; error: string };

export async function asAdmin<T>(creds: unknown, run: (db: SupabaseClient) => Promise<T>): Promise<ActionResult<T>> {
  try {
    const given = (creds && typeof creds === 'object' ? creds : {}) as Record<string, unknown>;
    const incoming = await headers();
    const h = new Headers();
    for (const k of ['x-forwarded-for', 'x-real-ip']) { const v = incoming.get(k); if (v) h.set(k, v); }
    for (const k of ['Authorization', 'X-Admin-Passcode']) { const v = given[k]; if (typeof v === 'string' && v) h.set(k, v); }
    const db = serviceClient();
    if ((await checkAdminAccess(db, new Request('http://admin.invalid', { headers: h }))) !== 'ok') return { ok: false, error: 'Not signed in' };
    return { ok: true, data: await run(db) };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : 'Something went wrong' };
  }
}
