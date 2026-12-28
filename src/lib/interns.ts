// Interns (migration 097): types, labels and small rules shared by the admin
// pages and the server. Pure. Interns stay out of the CRM on purpose: no
// contact, no email audience, no portal, no ⌘K record search.

export type InternStatus = 'active' | 'inactive' | 'completed';
export type PaymentStatus = 'pending' | 'paid';
export type AgreementStatus = 'draft' | 'sent' | 'signed' | 'cancelled';

export const INTERN_STATUSES: InternStatus[] = ['active', 'inactive', 'completed'];
export const INTERN_STATUS_LABEL: Record<InternStatus, string> = { active: 'Active', inactive: 'Inactive', completed: 'Completed' };
export const AGREEMENT_STATUS_LABEL: Record<AgreementStatus, string> = { draft: 'Draft', sent: 'Sent', signed: 'Signed', cancelled: 'Cancelled' };

export const PAYMENT_METHODS = ['Zelle', 'Cash App', 'Venmo', 'PayPal', 'Check', 'Cash', 'Bank transfer', 'Gift card'];
export const AGREEMENT_TYPES = ['Project agreement', 'Internship agreement', 'Confidentiality agreement', 'Photo release', 'Parent or guardian consent'];

/** Days the online signing link works after it's sent. */
export const SIGN_LINK_DAYS = 30;

export type Intern = {
  id: string; name: string; email: string | null; phone: string | null; role: string | null;
  start_date: string | null; status: InternStatus; is_minor: boolean;
  guardian_name: string | null; guardian_email: string | null; guardian_phone: string | null;
  notes: string | null; created_at: string;
};

export type InternPayment = {
  id: string; paid_on: string; amount_cents: number; project: string | null;
  method: string | null; status: PaymentStatus; reference: string | null;
};

export type SignerKind = 'intern' | 'guardian';
export const SIGNER_LABEL: Record<SignerKind, string> = { intern: 'Intern', guardian: 'Parent/guardian' };
export type AgreementSigner = { kind: SignerKind; name: string; email: string; emailed: boolean; signed_name: string | null; signed_at: string | null };

/** An agreement as the admin page gets it: no storage paths, keys or signing details beyond the name. */
export type InternAgreement = {
  id: string; agreement_type: string; status: AgreementStatus; date_sent: string | null; date_signed: string | null;
  guardian_consent: boolean; generated: boolean; for_minor: boolean;
  scope: string | null; fee_cents: number | null; start_date: string | null; due_date: string | null; cover_message: string | null;
  /** Who has to sign before Lauren does; empty for one that was only filed. */
  signers: AgreementSigner[];
  /** Everyone else has signed online: it's Lauren's turn. */
  ready: boolean;
  /** Lauren's signature, which completes an online one. */
  signed_name: string | null; link_expires_at: string | null;
  file_name: string | null; has_file: boolean; has_pdf: boolean;
};

export type InternRow = Pick<Intern, 'id' | 'name' | 'role' | 'status' | 'start_date' | 'is_minor'> & {
  paid_cents: number; pending_cents: number;
  /** The newest agreement that isn't a draft or cancelled. */
  agreement: 'sent' | 'ready' | 'signed' | null;
  consent_missing: boolean;
};

export const paymentTotals = (list: Pick<InternPayment, 'amount_cents' | 'status'>[]) => ({
  paid: list.reduce((t, p) => t + (p.status === 'paid' ? p.amount_cents : 0), 0),
  pending: list.reduce((t, p) => t + (p.status === 'pending' ? p.amount_cents : 0), 0),
});

/** A minor with no agreement that a parent has signed or consented to. */
export const consentMissing = (minor: boolean, agreements: Pick<InternAgreement, 'status' | 'guardian_consent'>[]) =>
  minor && !agreements.some((a) => (a.status === 'signed' || a.status === 'sent') && a.guardian_consent);

export type SignerContact = { kind: SignerKind; name: string; email: string | null };

/** Who gets an agreement to sign: the intern, and the parent/guardian too for a minor. Lauren signs last. */
export function agreementSigners(i: Pick<Intern, 'name' | 'email' | 'is_minor' | 'guardian_name' | 'guardian_email'>): SignerContact[] {
  const intern: SignerContact = { kind: 'intern', name: i.name, email: i.email };
  return i.is_minor ? [intern, { kind: 'guardian', name: i.guardian_name ?? '', email: i.guardian_email }] : [intern];
}

/** "$1,250.50" → 125050; null when it isn't an amount. */
export function centsFrom(text: string): number | null {
  const t = text.replace(/[$,\s]/g, '');
  if (!/^(\d+(\.\d{0,2})?|\.\d{1,2})$/.test(t)) return null;
  const cents = Math.round(Number(t) * 100);
  return cents <= 100_000_000 ? cents : null;
}

export const FILE_TYPES: Record<string, string> = { 'application/pdf': 'pdf', 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };
export const FILE_MAX = 15 * 1024 * 1024;

/** A calendar day (2026-12-28) → December 28, 2026. */
export const dayText = (d: string) =>
  new Date(`${d}T12:00:00Z`).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' });

export const dallasDay = (at: Date = new Date()) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Chicago' }).format(at);

/** One message for everyone who signs, so it has to read right to each of them. */
export function defaultCover(minor: boolean, internFirst: string): string {
  return minor
    ? `Here’s the agreement for ${internFirst}’s project with me. Since ${internFirst} is under 18, both ${internFirst} and a parent or guardian need to sign it. You each have your own email and link. Once you’ve both signed, I’ll sign it too and send you the finished copy. Reply to this email if you have any questions.`
    : 'Here’s the agreement for your project with me. Please read it over and sign it before we start. Once you’ve signed, I’ll sign it too and send you the finished copy. Reply to this email if you have any questions.';
}
