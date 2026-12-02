// Email setup services (migration 084). Pure: used by the estimate builder and
// the proposal Pricing tab through the price list drawer.
//
//   * "Domain + email setup – Built from code" / "– Hosted" sit in their website
//     type's add-ons, so the drawer's Website type switch already keeps them apart.
//   * "Nonprofit email setup" shows only for a nonprofit client or with the
//     nonprofit discount on, and it rules out both domain + email items (and they it).
//   * Any email setup item adds EMAIL_SETUP_NOTE to the estimate's notes.
// They're service fees, so the nonprofit discount applies (no "No discount").

export const NONPROFIT_EMAIL = 'Nonprofit email setup';
export const DOMAIN_EMAIL = ['Domain + email setup – Built from code', 'Domain + email setup – Hosted'];
export const EMAIL_EXTRAS = ['Additional mailbox setup', 'Email forwarding/aliases', 'Email migration'];

export const EMAIL_SETUP_NOTE = 'Email mailbox subscriptions are billed by the provider (Google Workspace or your website platform), not by Thrive. Verified nonprofits may qualify for free Google Workspace for Nonprofits.';

/** A line's name as the price list has it: without "(x2)", "(Optional)", "(Low end)"… */
const base = (name: string) => name.replace(/\s*\((x\d+|optional|low end|high end)\)/gi, '').trim().toLowerCase();
const is = (name: string, list: string[]) => list.some((n) => n.toLowerCase() === base(name));

export const isNonprofitEmail = (name: string) => is(name, [NONPROFIT_EMAIL]);
export const isDomainEmail = (name: string) => is(name, DOMAIN_EMAIL);
export const isEmailSetup = (name: string) => is(name, [NONPROFIT_EMAIL, ...DOMAIN_EMAIL, ...EMAIL_EXTRAS]);

/**
 * Whether the drawer offers this price list item, given what's on the estimate
 * (or ticked in the drawer) and whether the client counts as a nonprofit.
 */
export function emailItemShown(itemName: string, names: string[], nonprofit: boolean): boolean {
  if (isNonprofitEmail(itemName)) return nonprofit && !names.some(isDomainEmail);
  if (isDomainEmail(itemName)) return !names.some(isNonprofitEmail);
  return true;
}

/** Both kinds on one estimate (typed in by hand): the builder won't save. */
export function emailSetupConflict(names: string[]): string | null {
  return names.some(isNonprofitEmail) && names.some(isDomainEmail)
    ? 'Nonprofit email setup replaces Domain + email setup: keep one'
    : null;
}
