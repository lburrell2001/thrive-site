'use client';

// What every CRM page shares through the workspace layout: opening a
// contact in the side panel, a refresh signal after something changes, the
// contact list (for search and pickers) and the toast.

import { createContext, useContext } from 'react';
import type { CrmContactRow } from '@/types/crm';
import type { Fit } from '@/lib/fitScore';

export interface FitTarget { id: string; name?: string | null; company?: string | null; email?: string | null; fit?: Fit | null }

export interface CrmWorkspace {
  /** Open someone in the contact panel (and put them in the URL); 'client' opens on their portal work. */
  openContact: (contactId: string, dealId?: string | null, panel?: 'client' | null) => void;
  /** Bumps whenever data changed; pages refetch when it does. */
  version: number;
  refresh: () => void;
  contacts: CrmContactRow[] | null;
  /** Open the fit score dialog for someone. */
  scoreContact: (contact: FitTarget) => void;
  /** Fit scores are in (migration 085). */
  fitOn: boolean;
  notify: (message: string, tone?: 'ok' | 'error') => void;
}

export const CrmContext = createContext<CrmWorkspace | null>(null);

export function useCrm(): CrmWorkspace {
  const ctx = useContext(CrmContext);
  if (!ctx) throw new Error('useCrm must be used inside the CRM layout');
  return ctx;
}
