'use client';

import { adminHeaders } from '@/lib/adminSession';
import type { ActionResult } from '@/lib/adminAction';

/** Runs a server action with the admin sign-in; throws its error. */
export async function runAction<A extends unknown[], T>(action: (creds: Record<string, string>, ...args: A) => Promise<ActionResult<T>>, ...args: A): Promise<T> {
  const r = await action(await adminHeaders(), ...args);
  if (!r.ok) throw new Error(r.error);
  return r.data;
}
