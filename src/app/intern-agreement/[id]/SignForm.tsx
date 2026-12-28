'use client';

// The agreement and a typed-name signature, like the client contracts on /e.

import { useState } from 'react';
import { Markdown } from '@/lib/miniMarkdown';

export function SignForm({ id, token, title, body, as, minor, internName }: {
  id: string; token: string; title: string; body: string; as: 'intern' | 'guardian'; minor: boolean; internName: string;
}) {
  const [name, setName] = useState('');
  const [agreed, setAgreed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState(false);
  const guardian = as === 'guardian';
  const ready = agreed && name.trim().length >= 2;

  async function sign(e: React.FormEvent) {
    e.preventDefault();
    if (busy || !ready) return;
    setBusy(true); setError('');
    try {
      const res = await fetch(`/intern-agreement/${id}/sign`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token, name: name.trim(), agreed }),
      });
      const reply = (await res.json().catch(() => ({}))) as { error?: string };
      if (res.ok) { setDone(true); window.scrollTo({ top: 0 }); }
      else setError(reply.error ?? 'Something went wrong. Please try again.');
    } catch {
      setError('We couldn’t reach the server. Check your connection and try again.');
    }
    setBusy(false);
  }

  if (done) {
    return (
      <main className="agreement">
        <p className="proposalNotice proposalNoticeGood" role="status">Signed. Thank you! Once everyone has signed, I’ll email you the finished copy to keep.</p>
      </main>
    );
  }
  return (
    <main className="agreement">
      <p className="proposalNotice proposalNoticeWarn" style={{ marginBottom: 16 }}>
        {guardian ? `Please read this and sign at the bottom as ${internName}’s parent or legal guardian.`
          : minor ? `${internName}, please read this and sign at the bottom. Your parent or guardian signs from their own link.`
          : 'Please read this and sign at the bottom.'}
      </p>
      <div className="agreementPaper">
        <h1 className="agreementTitle">{title}</h1>
        <Markdown source={body} className="agreementBody" />
        <form className="agreementForm" onSubmit={sign} noValidate>
          <label className="agreementField">
            <span>{guardian ? 'Parent or guardian: type your full name to sign' : 'Type your full name to sign'}</span>
            <input value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" maxLength={160} required />
          </label>
          {name.trim().length > 1 && <p className="agreementSignature agreementPreview" aria-hidden>{name.trim()}</p>}
          <label className="agreementAgree">
            <input type="checkbox" checked={agreed} onChange={(e) => setAgreed(e.target.checked)} />
            <span>{guardian
              ? `I’m ${internName}’s parent or legal guardian. I’ve read this agreement, I agree to it and give my consent, and typing my name is my signature.`
              : minor ? `I’m ${internName}. I’ve read this agreement and agree to it, and typing my name is my signature.`
              : 'I’ve read this agreement and agree to it, and typing my name is my signature.'}</span>
          </label>
          {error && <p className="agreementError" role="alert">{error}</p>}
          <button type="submit" className="proposalFooterAction proposalFooterActionPrimary" disabled={busy || !ready}>{busy ? 'Signing…' : 'Sign The Agreement'}</button>
        </form>
      </div>
    </main>
  );
}
