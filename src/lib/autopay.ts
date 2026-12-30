// Automatic payments on recurring invoices (migration 104). Pure: the words the
// client agrees to, how often, and what happens after a card is declined —
// shared by the portal, admin and the server.

export type IntervalUnit = 'week' | 'month' | 'year';
export type Schedule = { amount_cents: number; interval_unit: IntervalUnit | null; interval_count: number | null; next_due_date: string; project_name?: string | null };

export type AutopayView = {
  id: string; subscription_id: string; status: 'offered' | 'active' | 'off';
  amount_cents: number; every: string; next_date: string; project_name: string;
  /** The schedule itself is running (not paused or stopped). */
  running: boolean;
  card: { brand: string; last4: string; exp: string } | null;
  consent: string; consented_at: string | null; stopped_by: 'client' | 'admin' | null;
  /** Declined, with when it's tried again (null = it isn't). */
  problem: { invoice_id: string; invoice_number: string; amount_cents: number; retry_on: string | null } | null;
};

export const usd = (cents: number) => (cents / 100).toLocaleString('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: cents % 100 ? 2 : 0 });
export const longDay = (ymd: string) => new Date(`${ymd.slice(0, 10)}T12:00:00Z`).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' });

/** "every month", "every 2 weeks". */
export function everyLabel(s: Pick<Schedule, 'interval_unit' | 'interval_count'>): string {
  const unit = s.interval_unit ?? 'month';
  const n = s.interval_count ?? 1;
  return n === 1 ? `every ${unit}` : `every ${n} ${unit}s`;
}

/** Exactly what they tick — stored with their yes. */
export function consentText(s: Schedule): string {
  return `I authorize Thrive Creative Studios to charge my card ${usd(s.amount_cents)} ${everyLabel(s)}, starting ${longDay(s.next_due_date)}${s.project_name?.trim() ? `, for ${s.project_name.trim()}` : ''}, until I turn it off. `
    + 'I can change my card or turn off automatic payments any time on my Billing page, and turning it off before a payment’s date stops that payment. '
    + 'Thrive will email me before each payment, and will ask me again before charging a higher amount.';
}

/** Does their yes still cover this? Less is fine; more, or more often, isn't. */
export function covered(agreed: { agreed_cents: number | null; agreed_interval_unit: string | null; agreed_interval_count: number | null }, s: Pick<Schedule, 'amount_cents' | 'interval_unit' | 'interval_count'>): boolean {
  return !!agreed.agreed_cents && s.amount_cents <= agreed.agreed_cents
    && (agreed.agreed_interval_unit ?? 'month') === (s.interval_unit ?? 'month') && (agreed.agreed_interval_count ?? 1) === (s.interval_count ?? 1);
}

/** Days until the next try after a decline: 3, then 4, then no more. */
export const RETRY_DAYS = [3, 4];

/** Declines the card networks say not to retry, or where only the client can finish it. */
const FINAL = new Set(['lost_card', 'stolen_card', 'pickup_card', 'restricted_card', 'card_not_supported', 'currency_not_supported', 'do_not_try_again', 'expired_card', 'fraudulent',
  'incorrect_number', 'invalid_account', 'invalid_number', 'merchant_blacklist', 'no_action_taken', 'not_permitted', 'revocation_of_all_authorizations', 'revocation_of_authorization',
  'security_violation', 'service_not_allowed', 'stop_payment_order', 'transaction_not_allowed', 'authentication_required']);

/** When to try again after attempt number `attempts` was declined, or null for not again. */
export function retryAt(attempts: number, code: string | null | undefined, now = new Date()): Date | null {
  if (code && FINAL.has(code)) return null;
  const days = RETRY_DAYS[attempts - 1];
  return days ? new Date(now.getTime() + days * 86_400_000) : null;
}

/** 10am in Dallas (standard time) on that day: charges and their emails land in working hours. */
export const chargeTime = (ymd: string) => `${ymd.slice(0, 10)}T16:00:00.000Z`;
