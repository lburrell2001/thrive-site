// Partner pricing (Dec 2026): an estimate on a deal marked as a subcontract
// job (076) goes to the prime, who doesn't choose an option there and then —
// they put Thrive's prices into their own proposal to their client, and accept
// the option their client picks later. The send email, text and estimate page
// say so; the PDF is attached as with every estimate.

import type { SupabaseClient } from '@supabase/supabase-js';
import { formatLineMoney, tierTotal, tiersOf, type LineItem } from './lineItems';

/** On a subcontract deal: partner pricing. Reads fail soft before 076. */
export async function isPartnerEstimate(db: SupabaseClient, est: { crm_deal_id?: string | null }): Promise<boolean> {
  if (!est.crm_deal_id) return false;
  const { data, error } = await db.from('subcontract_jobs').select('deal_id').eq('deal_id', est.crm_deal_id).maybeSingle();
  return !error && !!data;
}

/** "Essential $3,840 · Amplification $5,055 · Turnkey $7,000", or null without options. */
export function optionPrices(lines: LineItem[]): { tier: string; price: string }[] | null {
  const tiers = tiersOf(lines);
  return tiers.length ? tiers.map((tier) => ({ tier, price: formatLineMoney(tierTotal(lines, tier)) })) : null;
}
