// Client and subcontractor contracts (migration 078). Pure: kinds, placeholders
// and the signature fingerprint, shared by admin, the estimate page and routes.

export type ContractKind = 'client' | 'subcontract';
export type ContractStatus = 'sent' | 'signed' | 'void';

export const KIND_LABEL: Record<ContractKind, string> = {
  client: 'Client Services Agreement',
  subcontract: 'Subcontractor Agreement',
};

/** Every template edited in admin: the two contracts, plus the intern agreement (097). */
export type TemplateKind = ContractKind | 'intern' | 'intern_consent';
export const TEMPLATE_LABEL: Record<TemplateKind, string> = { ...KIND_LABEL, intern: 'Intern Project Agreement', intern_consent: 'Parent or Guardian Consent' };

export const STATUS_LABEL: Record<ContractStatus, string> = { sent: 'Waiting to sign', signed: 'Signed', void: 'Replaced' };

/** What admin can type in a template, and what it becomes. */
export const PLACEHOLDERS: { key: string; help: string }[] = [
  { key: 'client', help: 'Their company, else their name' },
  { key: 'name', help: 'The person’s name' },
  { key: 'date', help: 'The day it’s sent, e.g. December 1, 2026' },
  { key: 'estimate_number', help: 'The estimate that sent it, e.g. EST-012' },
  { key: 'project', help: 'That estimate’s project name' },
  { key: 'end_client', help: 'Subcontract jobs: the end client' },
  { key: 'end_client_for', help: 'Subcontract jobs: “ for <end client>”, or nothing' },
];

/** Fill-ins for the intern agreement and its parent/guardian consent (097). */
export const INTERN_PLACEHOLDERS: { key: string; help: string }[] = [
  { key: 'intern', help: 'The intern’s name' },
  { key: 'role', help: 'Their role' },
  { key: 'contacts', help: 'A list: the intern, the parent or guardian if they’re under 18, and you, with emails and phones' },
  { key: 'scope', help: 'The work, as typed when you create the agreement' },
  { key: 'fee', help: 'The fee, e.g. $250, or “$0 (unpaid)”' },
  { key: 'start_date', help: 'The start date, or “once this is signed”' },
  { key: 'due_date', help: 'The due date' },
  { key: 'date', help: 'The day it’s sent' },
  { key: 'intern_contact', help: 'The intern’s email and phone' },
  { key: 'guardian', help: 'The parent or guardian’s name (under 18 only)' },
  { key: 'guardian_contact', help: 'The parent or guardian’s email and phone (under 18 only)' },
];

export type ContractVars = Partial<Record<string, string>>;

/** {{key}} → its value; unknown or missing keys become empty. */
export function fillContract(body: string, vars: ContractVars): string {
  return body.replace(/\{\{\s*([a-z_]+)\s*\}\}/g, (_, k: string) => vars[k] ?? '').trim();
}

export const longDay = (iso: string) =>
  new Date(iso).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric', timeZone: 'America/Chicago' });
