// CRM shapes shared by the /api/crm routes and the admin CRM page.

import type { ClientPath } from '@/lib/clientPath';
import type { Fit } from '@/lib/fitScore';
import type { LeadStage, Magnet } from '@/lib/leadStages';
import type { SiteAudit } from '@/lib/websiteCheck';

export const CRM_STAGES = ['lead', 'contacted', 'proposal', 'won', 'lost'] as const;
export type CrmStage = (typeof CRM_STAGES)[number];

export const STAGE_LABEL: Record<CrmStage, string> = {
  lead: 'New lead',
  contacted: 'Contacted',
  proposal: 'Quote sent',
  won: 'Won',
  lost: 'Lost',
};

export const ACTIVITY_KINDS = ['note', 'call', 'text', 'dm', 'meeting', 'email'] as const;
export type CrmActivityKind = (typeof ACTIVITY_KINDS)[number];

/** A logged call keeps these in crm_activities.metadata. */
export const CALL_DIRECTIONS = ['outbound', 'inbound'] as const;
export type CallDirection = (typeof CALL_DIRECTIONS)[number];
export const CALL_OUTCOMES = ['connected', 'voicemail', 'no_answer'] as const;
export type CallOutcome = (typeof CALL_OUTCOMES)[number];

export const CALL_DIRECTION_LABEL: Record<CallDirection, string> = { outbound: 'I called', inbound: 'They called' };
export const CALL_OUTCOME_LABEL: Record<CallOutcome, string> = { connected: 'Talked', voicemail: 'Left voicemail', no_answer: 'No answer' };

export interface CallDetails {
  direction: CallDirection;
  outcome: CallOutcome;
  minutes: number | null;
}

/** One call on the Calls page: logged by hand, or booked through /book. */
/** A meeting from Lauren's Outlook calendar (calendar_events, migration 043). */
export interface CalendarMeeting {
  id: string;
  subject: string;
  starts_at: string;
  ends_at: string;
  is_all_day: boolean;
  location: string | null;
  join_url: string | null;
  web_link: string | null;
  contact_id: string | null;
  contact_name: string | null;
  company: string | null;
  phone: string | null;
  /** How the contact was found: an attendee's email, their name in the title, or by hand. */
  matched_by: 'email' | 'name' | 'manual' | null;
  /** Other people invited, by name or email. */
  attendees: string[];
}

export interface CrmCallRow {
  key: string;
  /** Set on logged calls (deletable). */
  activity_id: string | null;
  booking_id: string | null;
  contact_id: string | null;
  contact_name: string;
  company: string | null;
  phone: string | null;
  deal_id: string | null;
  deal_title: string | null;
  at: string;
  call: CallDetails | null;
  body: string | null;
  /** Set on meetings from the Outlook calendar. */
  meeting?: CalendarMeeting | null;
  /** Booked calls (093): a request waiting on 'you' (they asked) or 'them' (you asked); the Teams link once confirmed. */
  waiting_on?: 'you' | 'them' | null;
  join_url?: string | null;
  /** A phone call instead of Teams (100): `phone` is the number to call. */
  by_phone?: boolean;
}

export interface CrmCallLog {
  /** Call requests waiting on an answer (093), soonest first. */
  requests?: CrmCallRow[];
  /** Confirmed /book calls and Outlook calendar meetings from now on, soonest first. */
  upcoming: CrmCallRow[];
  /** Logged calls (and booked calls that have happened), newest first. */
  calls: CrmCallRow[];
}

/** A person. Their pieces of work are deals. */
export interface CrmContact {
  id: string;
  name: string;
  company: string | null;
  /** Their role: "Owner", "Marketing manager" (migration 042; undefined before it). */
  job_title?: string | null;
  /** Billing address for their PDFs and receipts (migration 072; undefined before it). */
  billing_address?: string | null;
  /** A nonprofit (migration 080): their estimates get the nonprofit discount by default; EIN and verified 501(c)(3). */
  is_nonprofit?: boolean;
  ein?: string | null;
  nonprofit_verified?: boolean;
  email: string | null;
  phone: string | null;
  source: string;
  tags: string[];
  portal_client_id: string | null;
  /** Null = never asked; only 'subscribed' receives newsletters. */
  newsletter_status: 'pending' | 'subscribed' | 'unsubscribed' | null;
  newsletter_source: string | null;
  newsletter_consent_note: string | null;
  newsletter_subscribed_at: string | null;
  newsletter_unsubscribed_at: string | null;
  website: string | null;
  /** Instagram handle without the @ (migration 037). */
  instagram: string | null;
  /** The part after facebook.com/ (migration 037). */
  facebook: string | null;
  /** On the Prospects list ('prospect'), or a prospect who became a lead ('converted'). */
  prospect_status: 'prospect' | 'converted' | null;
  prospected_at: string | null;
  converted_at: string | null;
  /** The last time they wrote back to any email. */
  replied_at: string | null;
  /** Their fit score (migration 085; undefined before it, null = not scored). */
  fit?: Fit | null;
  fit_scored_at?: string | null;
  /** Lauren's notes on them, and the last time she pressed Log Contact (migration 087). */
  notes?: string | null;
  last_contacted_at?: string | null;
  created_at: string;
  updated_at: string;
}

/** One opportunity with a contact: what the pipeline board shows. */
export interface CrmDeal {
  id: string;
  contact_id: string;
  title: string;
  stage: CrmStage;
  stage_changed_at: string;
  /** The whole contract. For a retainer the database keeps it at monthly × months. */
  value_cents: number | null;
  /** Set for a monthly retainer (migration 033). */
  monthly_cents: number | null;
  term_months: number | null;
  /** YYYY-MM-DD; blank means it starts the day it's won. */
  starts_on: string | null;
  lost_reason: string | null;
  /** Won work that's over: off the pipeline (migration 045; undefined before it). */
  closed_at?: string | null;
  closed_reason?: string | null;
  /** What their application points to (migration 086). Internal only. */
  recommended_package?: string | null;
  /** The board's column, every move into one, and when their free check went out (migration 087). */
  lead_stage?: LeadStage;
  lead_stage_log?: { to: LeadStage; at: string }[];
  check_sent_at?: string | null;
  source: string;
  created_at: string;
  updated_at: string;
}

/** A deal on the board, with its contact and just enough to flag it. */
export interface CrmDealCard extends CrmDeal {
  contact: Pick<CrmContact, 'id' | 'name' | 'company' | 'email' | 'tags' | 'portal_client_id'>;
  /** Open follow-ups are per contact; shown on each of their open deals. */
  open_tasks: number;
  /** Earliest due date among open tasks, YYYY-MM-DD. */
  next_task_due: string | null;
  next_task_title: string | null;
  new_inquiries: number;
  /** Latest builder proposal on this deal, for the card's one-line status. */
  latest_proposal: { status: string; total_cents: number; currency: string } | null;
  last_touch_at: string;
  /** Their portal login has been used at least once (a login never used reads "Sent", not "Client"). */
  portal_signed_in: boolean;
}

/** A contact in the Contacts list. */
export interface CrmContactRow extends CrmContact {
  deals: number;
  open_deals: number;
  won_value_cents: number;
  won_deals: number;
  last_touch_at: string;
}

export interface CrmTask {
  id: string;
  contact_id: string;
  title: string;
  due_date: string | null;
  completed_at: string | null;
  created_at: string;
}

export type TimelineKind =
  | 'note' | 'call' | 'text' | 'dm' | 'meeting' | 'email' | 'stage'
  | 'inquiry' | 'message' | 'proposal' | 'portal_proposal' | 'invoice' | 'estimate' | 'review' | 'newsletter' | 'prospect' | 'reply' | 'print' | 'visit'
  | 'request' | 'portal' | 'work' | 'contract';

export interface TimelineItem {
  /** Unique across sources, e.g. "activity:<uuid>". */
  key: string;
  kind: TimelineKind;
  at: string;
  title: string;
  body?: string | null;
  /** Small secondary line: amounts, statuses, delivery results. */
  meta?: string | null;
  href?: string | null;
  /** Set on notes Lauren wrote, which she can delete. */
  activityId?: string;
  /** The deal this entry is about, when it is about one. */
  dealId?: string | null;
  /** A logged call's direction, outcome and length. */
  call?: CallDetails | null;
}

export interface CrmInquiry {
  id: string;
  crm_deal_id: string | null;
  created_at: string;
  project_type: string | null;
  budget: string | null;
  timeline: string | null;
  message: string | null;
  status: string;
  /** Where the visit that sent it came from; null before tracking. */
  source: string | null;
  first_source: string | null;
}

export interface CrmLinkedProposal {
  id: string;
  crm_deal_id: string | null;
  title: string;
  status: string;
  total_cents: number;
  currency: string;
  updated_at: string;
}

export interface CrmContactDetail {
  contact: CrmContact;
  /** Newest first. */
  deals: CrmDeal[];
  /** Review requests and reviews, for the "Ask for a review" button on each deal. */
  reviews: { id: string; crm_deal_id: string | null; status: string; rating: number | null; requested_at: string | null }[];
  tasks: CrmTask[];
  timeline: TimelineItem[];
  inquiries: CrmInquiry[];
  /** Their latest Website Check (migration 086). */
  lead: { magnet: Magnet | null; heard: string | null; site: string | null; last_contact_at: string | null } | null;
  site_check: { created_at: string; audit: SiteAudit } | null;
  proposals: CrmLinkedProposal[];
  /** The proposal recipient record to preselect when starting a proposal. */
  proposal_client_id: string | null;
  portal: { id: string; name: string; paid_cents: number; outstanding_cents: number } | null;
  /** Their agreements (migration 078): sent, signed, replaced or cancelled. */
  contracts?: { id: string; kind: string; title: string; status: string; sent_at: string; signed_at: string | null }[];
  /** Lead → Estimate → Project → Launched → Monthly, and what's next (105). Null when there's no work with them. */
  path?: ClientPath | null;
}

/** A row on the Prospects list. */
export interface ProspectRow {
  id: string;
  name: string;
  company: string | null;
  email: string | null;
  website: string | null;
  instagram: string | null;
  facebook: string | null;
  phone: string | null;
  job_title?: string | null;
  tags: string[];
  prospected_at: string | null;
  created_at: string;
  fit?: Fit | null;
  newsletter_status: CrmContact['newsletter_status'];
  /** Emails sent to them: one-to-one and to audiences. */
  emails_sent: number;
  last_emailed_at: string | null;
  last_subject: string | null;
  /** DMs logged as sent on Instagram or Facebook. */
  dms_sent: number;
  last_dm_at: string | null;
  last_dm_platform: 'instagram' | 'facebook' | null;
  /** Texts logged as sent from Google Voice (the Text button). */
  texts_sent: number;
  last_text_at: string | null;
}

/** The CRM's Today page: what needs Lauren now. */
export interface CrmToday {
  replies: { id: string; contact_id: string | null; name: string; company: string | null; subject: string; text: string; received_at: string; forwarded: boolean }[];
  tasks: { id: string; contact_id: string; name: string; title: string; due_date: string | null }[];
  inquiries: { id: string; contact_id: string; name: string; project_type: string | null; created_at: string }[];
  /** Open deals with nothing logged for two weeks. */
  quiet: { id: string; contact_id: string; title: string; name: string; stage: CrmStage; last_touch_at: string }[];
  prospects: { total: number; never_emailed: number };
  pipeline_cents: number;
  won_this_month_cents: number;
}
