// Client and subcontractor contracts (migration 078). Pure: kinds, placeholders
// and the signature fingerprint, shared by admin, the estimate page and routes.

export type ContractKind = 'client' | 'subcontract';
export type ContractStatus = 'sent' | 'signed' | 'void';

export const KIND_LABEL: Record<ContractKind, string> = {
  client: 'Client Services Agreement',
  subcontract: 'Subcontractor Agreement',
};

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

export type ContractVars = Partial<Record<string, string>>;

/** {{key}} → its value; unknown or missing keys become empty. */
export function fillContract(body: string, vars: ContractVars): string {
  return body.replace(/\{\{\s*([a-z_]+)\s*\}\}/g, (_, k: string) => vars[k] ?? '').trim();
}

export const longDay = (iso: string) =>
  new Date(iso).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric', timeZone: 'America/Chicago' });
