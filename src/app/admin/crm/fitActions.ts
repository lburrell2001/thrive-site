'use server';

// Lauren's own fit score for someone. Admin-only (asAdmin).

import { z } from 'zod';
import { asAdmin, type ActionResult } from '@/lib/adminAction';
import { FIT_SIGNALS, manualFit, type Fit, type FitSignal } from '@/lib/fitScore';

const schema = z.object({
  yes: z.array(z.enum(FIT_SIGNALS.map((x) => x.key) as [FitSignal, ...FitSignal[]])),
  disqualified: z.boolean(),
  reason: z.string().trim().max(200),
}).refine((v) => !v.disqualified || v.reason, 'Add a short reason');

/** Saved as their score, or as "your estimate" under their application's score. */
export async function scoreManually(creds: Record<string, string>, contactId: string, input: unknown): Promise<ActionResult<null>> {
  return asAdmin(creds, async (db) => {
    const id = z.string().uuid().parse(contactId);
    const parsed = schema.safeParse(input);
    if (!parsed.success) throw new Error(parsed.error.issues[0]?.message ?? 'Invalid request');
    const mine = manualFit(parsed.data.yes, parsed.data.disqualified, parsed.data.reason);
    const { data: row, error } = await db.from('crm_contacts').select('fit').eq('id', id).maybeSingle();
    if (error) throw new Error(error.message);
    if (!row) throw new Error('That contact is gone');
    const now = row.fit as Fit | null;
    const save = db.from('crm_contacts').update(now?.application ? { fit: { ...now, estimate: mine } } : { fit: mine, fit_scored_at: new Date().toISOString() }).eq('id', id);
    // If their application landed meanwhile, its score must not be overwritten.
    const { data: done, error: failed } = await (now?.application ? save : save.is('fit->application', null)).select('id');
    if (failed) throw new Error(failed.message);
    if (!done?.length) throw new Error('They just applied. Reopen them and try again.');
    return null;
  });
}
