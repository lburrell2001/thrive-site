// Where a client is: Lead → Estimate → Project → Launched → Monthly, and the one
// thing to do next. Pure; the contact panel shows it (ClientPath.tsx).

import type { MonthlyPlanView } from './monthlyPlan';

export const PATH_STEPS = ['lead', 'estimate', 'project', 'launched', 'monthly'] as const;
export type PathStep = (typeof PATH_STEPS)[number];
export const STEP_LABEL: Record<PathStep, string> = { lead: 'Lead', estimate: 'Estimate', project: 'Project', launched: 'Launched', monthly: 'Monthly' };

export type ClientPath = {
  step: PathStep;
  /** Monthly is running while they're on another step (a new project). */
  monthly: boolean;
  line: string;
  next: { kind: 'link'; label: string; href: string } | { kind: 'monthly'; label: string; project_id: string | null } | null;
  plan: MonthlyPlanView | null;
};

type Deal = { id: string; title: string; stage: string; closed_at?: string | null; monthly_cents: number | null };
type Project = { id: string; name: string; status: string; kind?: string | null; progress?: number | null; archived?: boolean | null; completed_at?: string | null; crm_deal_id?: string | null };
type Quote = { id: string; status: string; crm_deal_id?: string | null; number?: string; kind: 'estimate' | 'proposal' };

export function clientPath(d: {
  contactId: string; portalId: string | null; deals: Deal[]; projects: Project[]; quotes: Quote[];
  plan: MonthlyPlanView | null; recurring: boolean;
}): ClientPath | null {
  const plan = d.plan;
  const running = plan?.state === 'active' || plan?.state === 'paused';
  const monthly = running || d.recurring || d.deals.some((x) => x.stage === 'won' && !x.closed_at && x.monthly_cents !== null);
  const deals = d.deals.filter((x) => x.id !== plan?.deal_id);
  const open = deals.filter((x) => ['lead', 'contacted', 'proposal'].includes(x.stage) && !x.closed_at);
  const work = d.projects.filter((p) => p.kind !== 'care' && p.status !== 'lost');
  const dealOf = (p: Project) => d.deals.find((x) => x.id === p.crm_deal_id);
  // A deal at Quote sent already has a portal project; it's under way once they've paid or work has begun.
  const under = work.filter((p) => !p.archived && !p.completed_at && (!dealOf(p) || dealOf(p)!.stage === 'won' || (p.progress ?? 0) > 0));
  const launched = work.filter((p) => p.completed_at).sort((a, b) => b.completed_at!.localeCompare(a.completed_at!));
  const quote = d.quotes.find((q) => ['sent', 'viewed', 'accepted', 'signed', 'invoiced'].includes(q.status) && (!q.crm_deal_id || open.some((x) => x.id === q.crm_deal_id)));
  const at = (step: PathStep, line: string, next: ClientPath['next']): ClientPath => ({ step, monthly, line, next, plan });

  if (under.length) {
    const p = under[0];
    const pct = p.progress ?? 0;
    return at('project', `${p.name}${pct ? `, ${pct}% done` : ' is under way'}${under.length > 1 ? `, and ${under.length - 1} more` : ''}`,
      { kind: 'link', label: pct >= 100 ? 'Finish project' : 'Open project', href: `/admin/projects/${p.id}${pct >= 100 ? '?finish=1' : ''}` });
  }
  if (monthly && !open.length) {
    return at('monthly', plan && running ? `${plan.name}${plan.state === 'paused' ? ', paused' : ''}` : 'On a monthly plan',
      plan?.project_id ? { kind: 'link', label: 'Open monthly work', href: `/admin/projects/${plan.project_id}` } : null);
  }
  if (open.length) {
    const deal = open[0];
    if (quote || deal.stage === 'proposal') {
      const said = quote && ['accepted', 'signed', 'invoiced'].includes(quote.status);
      return at('estimate', said ? `They said yes to ${deal.title}. Waiting on their first payment` : quote ? `Waiting on their answer for ${deal.title}` : `${deal.title} is at Quote sent`,
        quote ? { kind: 'link', label: quote.kind === 'proposal' ? 'Open proposal' : 'Open estimate', href: quote.kind === 'proposal' ? `/admin/crm/proposals/${quote.id}/edit` : `/admin/invoices?estimate=${quote.id}` }
          : estimateLink(d, deal));
    }
    return at('lead', deal.title, estimateLink(d, deal));
  }
  const won = deals.some((x) => x.stage === 'won');
  if (launched.length || won) {
    const p = launched[0];
    const waiting = plan?.state === 'offered' ? `${plan.name} is waiting on their OK` : plan?.state === 'approved' ? `They said yes to ${plan.name}. Its set-up needs finishing` : null;
    return at('launched', waiting ?? (p ? `${p.name} is finished` : 'Their work is finished'), waiting ? null : { kind: 'monthly', label: 'Move to monthly', project_id: p?.id ?? null });
  }
  return null;
}

const estimateLink = (d: { contactId: string; portalId: string | null }, deal: Deal) => ({
  kind: 'link' as const, label: 'Send estimate',
  href: `/admin/invoices?mode=estimate&${d.portalId ? `client=${d.portalId}` : `contact=${d.contactId}`}&project=${encodeURIComponent(deal.title)}`,
});
