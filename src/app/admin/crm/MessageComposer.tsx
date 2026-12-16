'use client';

// One place to message someone (UX overhaul phase 4). "Message" on a contact
// opens it, with three ways to reach them:
//   Write             — a quick email, and a text where they agreed to texts
//                       (the reminder system: logged in client_reminders);
//   From a template   — one of the designed email templates, edited for them
//                       (EmailDialog: logged in prospect_emails, drafts kept);
//   Google Voice text — typed here, pasted in Google Voice, logged as a text.
// Whichever it is, it lands on their timeline.

import { useCallback, useEffect, useState } from 'react';
import p from '../proposals/proposals.module.css';
import s from './crm.module.css';
import { apiSend } from '../proposals/adminApi';
import { ReminderBody } from '../ReminderDialog';
import { EmailDialog } from './EmailDialog';
import { LogTextForm } from './LogTextForm';
import type { ReminderPreview, ReminderResult } from '@/lib/reminders';

export type ComposerMode = 'write' | 'template' | 'text';

const MODES: { id: ComposerMode; label: string; hint: string }[] = [
  { id: 'write', label: 'Write', hint: 'A quick email from you, and a text if they agreed to texts.' },
  { id: 'template', label: 'From a template', hint: 'One of your designed emails, made about them.' },
  { id: 'text', label: 'Google Voice text', hint: 'From your own number: type it here, paste and send it in Google Voice.' },
];

export function MessageComposer({ contactId, name, email, phone, canWrite, initialMode = 'write', onClose, onDone }: {
  contactId: string;
  name: string;
  email: string | null;
  phone: string | null;
  /** They have an email, a phone or a portal login (somewhere a quick message can go). */
  canWrite: boolean;
  initialMode?: ComposerMode;
  onClose: () => void;
  /** Something was sent or logged: say this and refresh. */
  onDone: (message: string | null) => void;
}) {
  const available = (m: ComposerMode) => (m === 'write' ? canWrite : m === 'template' ? Boolean(email) : Boolean(phone));
  const [mode, setMode] = useState<ComposerMode>(() => (available(initialMode) ? initialMode : MODES.find((m) => available(m.id))?.id ?? 'write'));
  const [busy, setBusy] = useState(false);

  const loadPreview = useCallback(
    () => apiSend<ReminderPreview>('/api/admin', 'POST', { action: 'reminder_preview', target: { kind: 'crm_contact', id: contactId } }),
    [contactId],
  );

  useEffect(() => {
    if (mode === 'template') return; // EmailDialog handles its own keys
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && !busy) onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose, busy, mode]);

  if (mode === 'template') {
    return (
      <EmailDialog
        contactId={contactId}
        onBack={() => setMode('write')}
        onClose={onClose}
        onDone={(message) => { onDone(message); onClose(); }}
      />
    );
  }

  return (
    <>
      <div className={s.backdrop} style={{ zIndex: 60 }} onClick={() => { if (!busy) onClose(); }} />
      <div className={s.modal} style={{ zIndex: 61, width: 'min(560px, calc(100vw - 32px))' }} role="dialog" aria-modal="true" aria-labelledby="composer-title">
        <h2 id="composer-title" className={s.modalTitle}>Message {name}</h2>
        <div className={s.kindPicker} role="tablist" aria-label="How to reach them" style={{ marginTop: -4 }}>
          {MODES.map((m) => (
            <button key={m.id} type="button" role="tab" aria-selected={mode === m.id} disabled={!available(m.id) || busy}
              title={available(m.id) ? m.hint : m.id === 'text' ? 'No phone number saved' : m.id === 'template' ? 'No email address saved' : 'No email, phone or portal login'}
              className={`${p.filterChip} ${mode === m.id ? p.filterChipOn : ''}`} onClick={() => setMode(m.id)}>
              {m.label}
            </button>
          ))}
        </div>
        <p className={s.eventMeta} style={{ margin: '0 0 14px' }}>{MODES.find((m) => m.id === mode)!.hint}</p>

        {mode === 'write' && (
          <ReminderBody
            custom
            loadPreview={loadPreview}
            send={(input) =>
              apiSend<ReminderResult>('/api/admin', 'POST', {
                action: 'send_reminder',
                target: { kind: 'crm_contact', id: contactId, subject: input.subject },
                channels: input.channels,
                note: input.note,
              })
            }
            saveContact={async (proposalClientId, ph, smsOptIn) => {
              await apiSend(`/api/proposal-clients/${proposalClientId}`, 'PATCH', { phone: ph, sms_opt_in: smsOptIn });
            }}
            onBusy={setBusy}
            onClose={onClose}
            onSent={() => onDone(null)}
          />
        )}
        {mode === 'text' && (
          <LogTextForm
            contactId={contactId}
            contactName={name}
            phone={phone}
            autoFocus
            onCancel={onClose}
            onLogged={() => { onDone('Text logged.'); onClose(); }}
          />
        )}
      </div>
    </>
  );
}
