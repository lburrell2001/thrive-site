'use client';

// The reminder dialog: every Remind button (invoices, proposals, contracts,
// questionnaires, file requests, palettes, onboarding) and Message client.
//
// It opens on a preview from the server — who the reminder goes to and which
// channels are actually possible — so admin never picks "Text" for a client
// who has no number or has not agreed to texts.

import { useCallback, useEffect, useState } from 'react';
import type { ReminderPreview, ReminderResult, ReminderTarget } from '@/lib/reminders';
import { formatPhone } from '@/lib/phone';
import p from './proposals/proposals.module.css';
import s from './crm/crm.module.css';

function when(iso: string) {
  return new Date(iso).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
}

function StatusLine({ channel, status, to, error }: { channel: string; status: string; to: string | null; error: string | null }) {
  const text =
    status === 'sent' ? `sent${to ? ` to ${channel === 'Text' ? formatPhone(to) : to}` : ''}`
    : status === 'failed' ? `failed: ${error ?? 'unknown error'}`
    : error ? `not sent: ${error}` : 'not sent';
  return (
    <div style={{ fontSize: 13.5, color: status === 'failed' ? 'var(--a-danger)' : status === 'sent' ? '#111' : '#808080' }}>
      <strong>{channel}</strong> {text}
    </div>
  );
}

export interface ReminderDialogProps {
  title: string;
  /** A free-form message: asks for a subject, and the note becomes the body. */
  custom?: boolean;
  loadPreview: () => Promise<ReminderPreview>;
  send: (input: { channels: { email: boolean; sms: boolean }; note?: string; subject?: string }) => Promise<ReminderResult>;
  /** Only proposal recipients can have their number edited from here. */
  saveContact?: (proposalClientId: string, phone: string, smsOptIn: boolean) => Promise<void>;
  onClose: () => void;
  onSent?: () => void;
}

/**
 * What a reminder or message says and how it goes (email, a text where they
 * agreed to texts), then what happened. The body of ReminderDialog, and the
 * "Write" tab of the contact panel's message composer.
 */
export function ReminderBody({ custom, loadPreview, send, saveContact, onClose, onSent, onBusy }: Omit<ReminderDialogProps, 'title'> & {
  /** Sending: the dialog shouldn't close on Escape or a click outside. */
  onBusy?: (busy: boolean) => void;
}) {
  const [preview, setPreview] = useState<ReminderPreview | null>(null);
  const [loadError, setLoadError] = useState('');
  const [email, setEmail] = useState(false);
  const [sms, setSms] = useState(false);
  const [subject, setSubject] = useState('');
  const [note, setNote] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState<ReminderResult | null>(null);

  const [phone, setPhone] = useState('');
  const [consent, setConsent] = useState(false);
  const [savingContact, setSavingContact] = useState(false);

  // Bumped to re-fetch the preview after a number is saved.
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const pv = await loadPreview();
        if (cancelled) return;
        setLoadError('');
        setPreview(pv);
        setEmail(Boolean(pv.email));
        setSms(pv.smsAvailable);
        setPhone(pv.phone ? formatPhone(pv.phone) : '');
      } catch (e) {
        if (!cancelled) setLoadError(e instanceof Error ? e.message : 'Could not load reminder');
      }
    })();
    return () => { cancelled = true; };
  }, [loadPreview, reloadKey]);

  async function handleSend() {
    setSending(true); onBusy?.(true); setError('');
    try {
      const r = await send({ channels: { email, sms }, note: note.trim() || undefined, subject: custom ? subject.trim() : undefined });
      setResult(r);
      if (r.email.status === 'sent' || r.sms.status === 'sent') onSent?.();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not send');
    }
    setSending(false); onBusy?.(false);
  }

  async function handleSaveContact() {
    if (!preview?.proposalClientId || !saveContact) return;
    setSavingContact(true); setError('');
    try {
      await saveContact(preview.proposalClientId, phone, consent);
      setReloadKey((k) => k + 1);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save number');
    }
    setSavingContact(false);
  }

  // A proposal recipient without a usable number can get one right here.
  const canEditContact =
    Boolean(saveContact && preview?.proposalClientId) &&
    !preview?.smsAvailable &&
    preview?.smsBlockedReason !== 'Text messages are not set up yet';

  const canSend = !sending && (email || sms) && (!custom || (subject.trim() && note.trim()));

  if (loadError) return <p style={{ color: 'var(--a-danger)', fontSize: 13.5 }}>{loadError}</p>;
  if (!preview) return <p className={s.eventMeta}>Loading…</p>;

  if (result) {
    return (
      <>
        <div style={{ display: 'grid', gap: 6, background: '#f6f6f6', borderRadius: 14, padding: '12px 14px' }}>
          <StatusLine channel="Email" {...result.email} />
          <StatusLine channel="Text" {...result.sms} />
        </div>
        <p className={s.eventMeta} style={{ marginTop: 8 }}>It’s on their timeline.</p>
        <div className={s.modalActions}>
          <button type="button" className={`${p.btn} ${p.btnPrimary}`} onClick={onClose}>Done</button>
        </div>
      </>
    );
  }

  return (
    <div style={{ display: 'grid', gap: 14 }}>
      <p className={s.eventMeta} style={{ margin: 0 }}>{preview.summary} · to {preview.recipient || 'client'}</p>

      <div className={s.kindPicker} role="group" aria-label="Send by" style={{ margin: 0 }}>
        <button type="button" aria-pressed={email} disabled={!preview.email} className={`${p.filterChip} ${email ? p.filterChipOn : ''}`} onClick={() => setEmail((v) => !v)}
          title={preview.email ?? 'No email on file'}>
          {email ? '✓ ' : ''}Email{preview.email ? ` · ${preview.email}` : ' · none on file'}
        </button>
        <button type="button" aria-pressed={sms} disabled={!preview.smsAvailable} className={`${p.filterChip} ${sms ? p.filterChipOn : ''}`} onClick={() => setSms((v) => !v)}
          title={preview.smsAvailable ? formatPhone(preview.phone) : preview.smsBlockedReason ?? ''}>
          {sms ? '✓ ' : ''}Text{preview.smsAvailable ? ` · ${formatPhone(preview.phone)}` : ` · ${preview.smsBlockedReason?.toLowerCase() ?? 'not available'}`}
        </button>
      </div>

      {canEditContact && (
        <div style={{ border: '1px dashed var(--a-border, #e5e5e5)', borderRadius: 14, padding: 12, display: 'grid', gap: 8 }}>
          <span className={s.miniLabel}>Mobile number</span>
          <input className={p.input} value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="(555) 123-4567" inputMode="tel" />
          <label style={{ display: 'flex', gap: 8, alignItems: 'flex-start', fontSize: 13 }}>
            <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} style={{ marginTop: 2 }} />
            They agreed to receive text messages from Thrive Creative Studios
          </label>
          <div>
            <button type="button" className={`${p.btn} ${p.btnSmall}`} disabled={savingContact || !phone.trim()} onClick={handleSaveContact}>
              {savingContact ? 'Saving…' : 'Save number'}
            </button>
          </div>
        </div>
      )}

      {custom && (
        <label>
          <span className={s.miniLabel}>Subject</span>
          <input className={p.input} value={subject} onChange={(e) => setSubject(e.target.value)} maxLength={160} placeholder="Quick question about your project" autoFocus />
        </label>
      )}

      <label>
        <span className={s.miniLabel}>{custom ? 'Message' : 'Personal note (optional)'}</span>
        <textarea className={p.textarea} style={{ minHeight: 96 }} value={note} onChange={(e) => setNote(e.target.value)} maxLength={600}
          placeholder={custom ? 'Write your message…' : 'Just checking in. Let me know if you have any questions!'} />
        {sms && <span className={s.eventMeta}>The {custom ? 'message' : 'note'} goes in the text too, so keep it short.</span>}
      </label>

      {preview.history.length > 0 && (
        <div>
          <span className={s.miniLabel}>Sent before</span>
          <div style={{ display: 'grid', gap: 3 }}>
            {preview.history.map((h) => (
              <span key={h.id} className={s.eventMeta}>
                {when(h.created_at)} ·{' '}
                {[h.email_status !== 'skipped' && `email ${h.email_status}`, h.sms_status !== 'skipped' && `text ${h.sms_status}`].filter(Boolean).join(', ') || 'nothing sent'}
              </span>
            ))}
          </div>
        </div>
      )}

      {error && <p style={{ color: 'var(--a-danger)', fontSize: 13.5, margin: 0 }}>{error}</p>}

      <div className={s.modalActions} style={{ marginTop: 0 }}>
        <button type="button" className={p.btn} disabled={sending} onClick={onClose}>Cancel</button>
        <button type="button" className={`${p.btn} ${p.btnPrimary}`} disabled={!canSend} onClick={handleSend}>
          {sending ? 'Sending…' : custom ? 'Send message' : 'Send reminder'}
        </button>
      </div>
    </div>
  );
}

/** Remind (invoices, proposals, questionnaires, files, palettes, contracts) and Message client, everywhere. */
export function ReminderDialog({ title, ...rest }: ReminderDialogProps) {
  const [busy, setBusy] = useState(false);
  const { onClose } = rest;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && !busy) onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose, busy]);
  return (
    <>
      <div className={s.backdrop} style={{ zIndex: 60 }} onClick={() => { if (!busy) onClose(); }} />
      <div className={s.modal} style={{ zIndex: 61, width: 'min(520px, calc(100vw - 32px))' }} role="dialog" aria-modal="true" aria-label={title}>
        <h2 className={s.modalTitle}>{title}</h2>
        <ReminderBody {...rest} onBusy={setBusy} />
      </div>
    </>
  );
}

type AdminApi = (body: Record<string, unknown>) => Promise<Record<string, unknown>>;

/**
 * For the client admin page: open a reminder for any portal target through
 * the /api/admin passcode route. Render `dialog` once; call `remind` from
 * any button.
 */
export function usePortalReminder(api: AdminApi, onSent?: () => void) {
  const [open, setOpen] = useState<{ target: ReminderTarget; title: string } | null>(null);

  const remind = useCallback((target: ReminderTarget, title: string) => setOpen({ target, title }), []);

  const loadPreview = useCallback(async () => {
    const r = await api({ action: 'reminder_preview', target: open?.target });
    if (r.error) throw new Error(String(r.error));
    return r.data as ReminderPreview;
  }, [api, open]);

  const dialog = open ? (
    <ReminderDialog
      key={JSON.stringify(open.target)}
      title={open.title}
      custom={open.target.kind === 'custom'}
      loadPreview={loadPreview}
      send={async ({ channels, note, subject }) => {
        const target = open.target.kind === 'custom' ? { ...open.target, subject } : open.target;
        const r = await api({ action: 'send_reminder', target, channels, note });
        if (r.error) throw new Error(String(r.error));
        return r.data as ReminderResult;
      }}
      onClose={() => setOpen(null)}
      onSent={onSent}
    />
  ) : null;

  return { remind, dialog };
}

/** "Reminded 3d ago", from the reminder log for one target. */
export function lastRemindedLabel(
  reminders: { target_type: string; target_id: string | null; created_at: string }[] | undefined,
  kind: string,
  id: string | null,
): string | null {
  const hit = reminders?.find((r) => r.target_type === kind && (id === null || r.target_id === id));
  if (!hit) return null;
  const days = Math.floor((Date.now() - new Date(hit.created_at).getTime()) / 86_400_000);
  return days <= 0 ? 'Reminded today' : days === 1 ? 'Reminded yesterday' : `Reminded ${days}d ago`;
}
