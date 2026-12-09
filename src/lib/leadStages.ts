// The pipeline board's columns (crm_deals.lead_stage, migration 087) and how
// they line up with a deal's stage, which payments and proposals follow. Pure.

import type { CrmDeal, CrmStage } from '@/types/crm';

export const LEAD_STAGES = ['new', 'checked', 'applied', 'call', 'proposal', 'signed', 'nurture', 'no'] as const;
export type LeadStage = (typeof LEAD_STAGES)[number];

export const LEAD_LABEL: Record<LeadStage, string> = {
  new: 'New', checked: 'Checked', applied: 'Applied', call: 'Call', proposal: 'Proposal', signed: 'Signed', nurture: 'Nurture', no: 'No',
};

export const LEAD_COLOR: Record<LeadStage, string> = {
  new: '#e50586', checked: '#fd6100', applied: '#9409ce', call: '#3943b7', proposal: '#9409ce', signed: '#0cf574', nurture: '#fd6100', no: '#141414',
};

/** A deal's column; worked out from its stage before migration 087. */
export function leadStageOf(d: Pick<CrmDeal, 'stage' | 'lead_stage'>): LeadStage {
  return d.lead_stage ?? ({ lead: 'new', contacted: 'new', proposal: 'proposal', won: 'signed', lost: 'no' } as const)[d.stage];
}

/** The deal stage behind a column. Signed isn't Won until they pay (065). */
export function crmStageFor(to: LeadStage, current: CrmStage): CrmStage {
  switch (to) {
    case 'new': return 'lead';
    case 'checked': case 'call': return 'contacted';
    case 'applied': case 'nurture': return current === 'lead' ? 'lead' : 'contacted';
    case 'proposal': return 'proposal';
    case 'signed': return current === 'won' ? 'won' : 'proposal';
    case 'no': return 'lost';
  }
}

export type Magnet = 'brand' | 'website';
export const MAGNET_LABEL: Record<Magnet, string> = { brand: 'Brand Check', website: 'Website Check' };

/** Days without contact before a card in Call or Proposal turns red. */
export const QUIET_AFTER = 4;

// Sources the CRM writes itself, which say nothing about where someone came from.
const GENERIC = new Set(['', 'inquiry', 'manual', 'portal', 'proposal', 'estimate', 'booking', 'prospecting']);
const NICE: Record<string, string> = {
  instagram: 'Instagram', facebook: 'Facebook', google: 'Google', 'chatgpt.com': 'ChatGPT', 'email reply': 'Email outreach', phone: 'Text or call',
  print: 'Print', direct: 'Direct', inquiry: 'Website', booking: 'Website', prospecting: 'Outreach', portal: 'Existing client',
};
const nice = (v: string) => NICE[v.toLowerCase()] ?? v.charAt(0).toUpperCase() + v.slice(1);

/** Where a lead came from, in words: what was entered, what they told us, how they reached the site, or how they were added. */
export function leadSource(x: { deal: string; contact: string; heard?: string | null; site?: string | null }): string {
  const deal = x.deal.trim(), contact = x.contact.trim();
  if (deal === 'portal') return 'Existing client';
  for (const v of [GENERIC.has(deal) ? '' : deal, x.heard, x.site, GENERIC.has(contact) ? '' : contact]) if (v?.trim()) return nice(v.trim());
  if (contact === 'prospecting') return 'Outreach';
  return deal === 'inquiry' || contact === 'inquiry' ? 'Website' : 'Not recorded';
}
