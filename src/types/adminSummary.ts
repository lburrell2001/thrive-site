// What needs attention, for the admin home page and the weekly digest.
// Built by src/lib/adminSummary.ts.

import type { CrmStage } from '@/types/crm';
import type { Insight } from '@/types/analytics';

export interface FollowUpItem {
  id: string;
  title: string;
  due_date: string;
  overdue: boolean;
  contact_id: string;
  contact_name: string;
}

export interface InquiryItem {
  id: string;
  created_at: string;
  name: string;
  email: string;
  project_type: string | null;
  budget: string | null;
  source: string | null;
  contact_id: string | null;
  deal_id: string | null;
}

export interface AwaitingProposal {
  /** 'builder' proposals live at /admin/crm/proposals; 'portal' ones are uploaded PDFs. */
  kind: 'builder' | 'portal';
  id: string;
  title: string;
  client_name: string;
  status: string;
  total_cents: number | null;
  currency: string;
  /** When it was sent (builder) or uploaded (portal). */
  since: string | null;
  viewed: boolean;
  client_id: string | null;
  last_reminded_at: string | null;
}

export interface UnpaidInvoice {
  id: string;
  invoice_number: string;
  project_name: string | null;
  amount_cents: number;
  due_date: string;
  overdue: boolean;
  client_id: string;
  client_name: string;
  last_reminded_at: string | null;
}

export interface ReviewToApprove {
  id: string;
  display_name: string | null;
  rating: number | null;
  body: string | null;
  submitted_at: string | null;
}

/** A deal won recently with no review asked for yet. */
export interface ReviewCandidate {
  deal_id: string;
  deal_title: string;
  contact_id: string;
  contact_name: string;
  won_at: string;
}

/** A /book call or a meeting from the Outlook calendar. */
export interface UpcomingCall {
  id: string;
  starts_at: string;
  /** The contact, or the meeting's title when it has no contact. */
  name: string;
  company: string | null;
  notes: string | null;
  contact_id: string | null;
  /** Undefined on older summaries = booking. */
  kind?: 'booking' | 'meeting';
  /** Outlook meetings: calendar_events id, title and links. */
  event_id?: string;
  subject?: string;
  ends_at?: string;
  join_url?: string | null;
  web_link?: string | null;
  matched_by?: 'email' | 'name' | 'manual' | null;
}

export interface AdminSummary {
  /** Dallas date the summary was built for, YYYY-MM-DD. */
  today: string;
  /** Open tasks due up to a week from today, overdue first. */
  followUps: FollowUpItem[];
  newInquiries: InquiryItem[];
  pipeline: {
    stages: Record<CrmStage, { count: number; value_cents: number }>;
    open_value_cents: number;
    won_this_month_cents: number;
  };
  proposalsAwaiting: AwaitingProposal[];
  unpaidInvoices: UnpaidInvoice[];
  unpaidTotals: { overdue_cents: number; due_cents: number };
  reviewsToApprove: ReviewToApprove[];
  /** Booked calls in the next 7 days. */
  upcomingCalls: UpcomingCall[];
  /** Calls clients asked for, waiting on Lauren to approve (093). */
  callRequests?: UpcomingCall[];
  reviewCandidates: ReviewCandidate[];
  /** Last 7 days vs the 7 before; null if analytics could not load. */
  traffic: {
    visits: number;
    previous_visits: number;
    inquiries: number;
    previous_inquiries: number;
    top_source: { source: string; visits: number } | null;
    top_insight: Insight | null;
    /** Google search for the same week, when Search Console is connected. */
    search: {
      clicks: number;
      previous_clicks: number;
      impressions: number;
      top_queries: { query: string; clicks: number; position: number }[];
    } | null;
  } | null;
}
