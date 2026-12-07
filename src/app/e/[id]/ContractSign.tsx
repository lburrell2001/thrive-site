'use client';

// The agreement (migration 078) under an accepted estimate: the full text, then
// a typed-name signature. Once signed it shows who signed and when, with a
// print button for their copy.

import { useState } from 'react';
import { Markdown } from '@/lib/miniMarkdown';

export type ShownContract = {
  id: string; title: string; body: string; status: 'sent' | 'signed' | 'void';
  signed_name: string | null; signed_at: string | null; signature_hash: string | null;
};

const longDay = (iso: string) => new Date(iso).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' });

export function ContractSign({ estimateId, token, contract, clientName }: { estimateId: string; token: string; contract: ShownContract; clientName: string | null }) {
  const [name, setName] = useState(clientName?.split(' · ')[0] ?? '');
  const [agreed, setAgreed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [signedAt, setSignedAt] = useState<string | null>(contract.status === 'signed' ? contract.signed_at : null);
  const [signedName, setSignedName] = useState(contract.signed_name);

  async function sign(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    setBusy(true); setError('');
    try {
      const res = await fetch(`/e/${estimateId}/contract`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token, contractId: contract.id, name: name.trim(), agreed }),
      });
      const body = (await res.json().catch(() => ({}))) as { error?: string; signed_at?: string };
      if (!res.ok) setError(body.error ?? 'Something went wrong. Please try again.');
      else { setSignedAt(body.signed_at ?? new Date().toISOString()); setSignedName(name.trim()); }
    } catch {
      setError('We couldn’t reach the server. Check your connection and try again.');
    }
    setBusy(false);
  }

  return (
    <section id="agreement" className="agreement" aria-labelledby="agreement-title">
      {signedAt
        ? <p className="proposalNotice proposalNoticeGood">Signed by {signedName} on {longDay(signedAt)}. Thank you! {contract.status === 'sent' ? 'Your invoice is ready to pay in your client portal.' : ''}</p>
        : <p className="proposalNotice proposalNoticeWarn">One more step: read and sign our agreement below. Your invoice unlocks for payment as soon as it’s signed.</p>}
      <div className="agreementPaper">
        <h2 id="agreement-title" className="agreementTitle">{contract.title}</h2>
        <Markdown source={contract.body} className="agreementBody" />
        {signedAt ? (
          <div className="agreementSigned">
            <div><span>Signed by</span><strong className="agreementSignature">{signedName}</strong></div>
            <div><span>Date</span><strong>{longDay(signedAt)}</strong></div>
            {/* The name in the agreement itself: ones sent before Dec 7, 2026 say Studios. */}
            <div><span>For {contract.body.includes('Thrive Creative Studios') ? 'Thrive Creative Studios' : 'Thrive Creative Studio'}</span><strong className="agreementSignature">Lauren Burrell</strong></div>
            <button type="button" className="proposalFooterAction agreementPrint" onClick={() => window.print()}>Print or save a copy</button>
          </div>
        ) : (
          <form className="agreementForm" onSubmit={sign} noValidate>
            <label className="agreementField">
              <span>Type your full name to sign</span>
              <input value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" required />
            </label>
            {name.trim().length > 1 && <p className="agreementSignature agreementPreview" aria-hidden>{name.trim()}</p>}
            <label className="agreementAgree">
              <input type="checkbox" checked={agreed} onChange={(e) => setAgreed(e.target.checked)} />
              <span>I’ve read this agreement and agree to it, and typing my name is my signature.</span>
            </label>
            {error && <p className="agreementError" role="alert">{error}</p>}
            <button type="submit" className="proposalFooterAction proposalFooterActionPrimary" disabled={busy || !agreed || name.trim().length < 2}>
              {busy ? 'Signing…' : 'Sign the agreement'}
            </button>
          </form>
        )}
      </div>
    </section>
  );
}
