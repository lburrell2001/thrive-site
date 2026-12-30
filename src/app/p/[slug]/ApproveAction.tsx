"use client";

// "Approve proposal" (replaces the old typed signature, Nov 2026). The client
// picks an option when there are tiers — required, nothing is preselected —
// ticks any extras, sees their total and deposit, then gives their name and
// email and agrees. Posts to ./sign, which records the approval (who, when,
// IP, a snapshot of what they approved) exactly as a signature was.

import { useState } from "react";
import { rangeLabel, type ProposalChoices, type ProposalPhase } from "@/lib/proposalChoices";
import { ClientDialog } from "@/components/ClientDialog";

interface ApproveResult {
  totalLabel: string;
  depositLabel: string;
  depositPercent: number;
  portalPath: string;
  needsSetup?: boolean;
  /** Pay over time on request (migration 082): no invoice until Lauren sets up the plan. */
  planPending?: boolean;
  receiptEmail: string;
  /** Phases (migration 062): what they approved. */
  phases?: string[];
}

export function ApproveAction({
  slug,
  token,
  pdfHref,
  termsUrl,
  choices,
  currency = "USD",
  totalCents,
  monthlyCents = 0,
  depositPercent,
  phases,
  ranged = false,
  rangeHighCents,
  payOverTime = false,
}: {
  slug: string;
  token: string;
  pdfHref: string;
  termsUrl?: string;
  choices?: ProposalChoices | null;
  currency?: string;
  /** The total when there's nothing to choose. */
  totalCents: number;
  /** The monthly part of totalCents: shown apart, never in the deposit (103). */
  monthlyCents?: number;
  depositPercent: number;
  /** Phases (migration 062): approved phase by phase — no total, no deposit. */
  phases?: ProposalPhase[] | null;
  /** Price ranges (migration 063): a low – high price, finalised in an estimate (no deposit, no invoice yet). */
  ranged?: boolean;
  /** The high end when there are no tiers (totalCents is the low end). */
  rangeHighCents?: number;
  /** Pay over time on request (migration 082): they choose Pay now or Pay over time. */
  payOverTime?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [tier, setTier] = useState<string | null>(null);
  const [extras, setExtras] = useState<string[]>([]);
  const [picked, setPicked] = useState<string[]>(() => (phases ?? []).map((p) => p.name));
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [agreed, setAgreed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState<ApproveResult | null>(null);
  const [payChoice, setPayChoice] = useState<"now" | "over_time" | null>(null);

  const money = (c: number) =>
    new Intl.NumberFormat("en-US", { style: "currency", currency, minimumFractionDigits: c % 100 ? 2 : 0 }).format(c / 100);
  const needsTier = !!choices?.tiers.length;
  const base = needsTier ? choices!.tiers.find((t) => t.name === tier)?.total_cents ?? null : totalCents;
  const total = base === null ? null : base + (choices?.extras.filter((e) => extras.includes(e.id)).reduce((n, e) => n + e.amount_cents, 0) ?? 0);
  const highBase = ranged ? (needsTier ? choices!.tiers.find((t) => t.name === tier)?.high_cents ?? null : rangeHighCents ?? totalCents) : base;
  const high = highBase === null ? null : highBase + (choices?.extras.filter((e) => extras.includes(e.id)).reduce((n, e) => n + e.amount_cents, 0) ?? 0);
  const rangeOf = total === null ? null : ranged && high !== null && high !== total ? `${money(total)} – ${money(high)}` : null;
  // Monthly services are shown beside the project total and billed on their own (103).
  const monthly = (needsTier ? choices!.tiers.find((t) => t.name === tier)?.monthly_cents ?? 0 : monthlyCents)
    + (choices?.extras.filter((e) => e.monthly && extras.includes(e.id)).reduce((n, e) => n + e.amount_cents, 0) ?? 0);
  const project = total === null ? null : total - monthly;
  const totalText = total === null || project === null ? null : rangeOf ?? (project > 0 || !monthly ? money(project) : `${money(monthly)}/month`);
  const billed = project === null ? null : project > 0 ? project : monthly;
  const deposit = !ranged && billed !== null && depositPercent > 0 && depositPercent < 100 ? Math.round((billed * depositPercent) / 100) : null;
  const ready = (!needsTier || !!tier) && (!phases || picked.length > 0) && (!payOverTime || !!payChoice) && name.trim() && /\S+@\S+\.\S+/.test(email) && agreed;

  async function approve(e: React.FormEvent) {
    e.preventDefault();
    if (!ready) return;
    setBusy(true);
    setError("");
    try {
      const res = await fetch(`/p/${encodeURIComponent(slug)}/sign`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          signerName: name.trim(),
          signerEmail: email.trim(),
          typedName: name.trim(),
          agreedTerms: true,
          token,
          ...(phases ? { phases: picked } : choices ? { selection: { tier, optional: extras } } : {}),
          ...(payOverTime && payChoice ? { payment: payChoice } : {}),
        }),
      });
      const body = (await res.json().catch(() => ({}))) as { data?: ApproveResult; error?: string };
      if (!res.ok || body.error || !body.data) setError(body.error ?? "Something went wrong. Please try again.");
      else setResult(body.data);
    } catch {
      setError("We couldn’t reach the server. Check your connection and try again.");
    }
    setBusy(false);
  }

  return (
    <>
      <button type="button" className="proposalFooterAction proposalFooterActionPrimary" onClick={() => setOpen(true)}>
        Approve proposal
      </button>

      <ClientDialog open={open} onClose={() => { if (result) window.location.reload(); else setOpen(false); }} labelledBy="approve-title" locked={busy} wide={!!choices || !!phases}>
        {result && ranged && !phases ? (
          <div className="pdDone">
            <span className="pdCheck" aria-hidden>✓</span>
            <h2 id="approve-title" className="pdTitle">Approved — thank you!</h2>
            <p className="pdLead">Your receipt is on its way to {result.receiptEmail}.</p>
            <dl className="pdSummary">
              {tier && <div><dt>Your option</dt><dd>{tier}</dd></div>}
              <div><dt>Price range</dt><dd>{totalText}</dd></div>
            </dl>
            <p className="pdLead">Lauren will send you the estimate with the final price next — nothing is invoiced until you accept it.</p>
            <div className="pdActions">
              <a className="pdBtn pdBtnGhost" href={pdfHref} target="_blank" rel="noopener noreferrer">Save a PDF</a>
              <button type="button" className="pdBtn" onClick={() => window.location.reload()}>Done</button>
            </div>
          </div>
        ) : result && phases ? (
          <div className="pdDone">
            <span className="pdCheck" aria-hidden>✓</span>
            <h2 id="approve-title" className="pdTitle">Approved — thank you!</h2>
            <p className="pdLead">Your receipt is on its way to {result.receiptEmail}.</p>
            <dl className="pdSummary">
              <div><dt>{(result.phases ?? picked).length === 1 ? "Phase" : "Phases"}</dt><dd>{(result.phases ?? picked).join(", ")}</dd></div>
            </dl>
            <p className="pdLead">Lauren will send you the estimate for {(result.phases ?? picked).length === 1 ? "this phase" : "each phase"} next — nothing is invoiced until you accept it.</p>
            <div className="pdActions">
              <a className="pdBtn pdBtnGhost" href={pdfHref} target="_blank" rel="noopener noreferrer">Save a PDF</a>
              <button type="button" className="pdBtn" onClick={() => window.location.reload()}>Done</button>
            </div>
          </div>
        ) : result?.planPending ? (
          <div className="pdDone">
            <span className="pdCheck" aria-hidden>✓</span>
            <h2 id="approve-title" className="pdTitle">Approved — thank you!</h2>
            <p className="pdLead">Your receipt is on its way to {result.receiptEmail}.</p>
            <dl className="pdSummary">
              {tier && <div><dt>Your option</dt><dd>{tier}</dd></div>}
              <div><dt>Total</dt><dd>{result.totalLabel}</dd></div>
              <div><dt>Payment</dt><dd>Pay over time</dd></div>
            </dl>
            <p className="pdLead">Lauren will be in touch to set up your payment plan. Then your invoice comes to your client portal with each payment and its date — nothing is due until then.</p>
            <div className="pdActions">
              <a className="pdBtn pdBtnGhost" href={pdfHref} target="_blank" rel="noopener noreferrer">Save a PDF</a>
              <button type="button" className="pdBtn" onClick={() => window.location.reload()}>Done</button>
            </div>
          </div>
        ) : result ? (
          <div className="pdDone">
            <span className="pdCheck" aria-hidden>✓</span>
            <h2 id="approve-title" className="pdTitle">Approved — thank you!</h2>
            <p className="pdLead">Your receipt is on its way to {result.receiptEmail}.</p>
            <dl className="pdSummary">
              <div><dt>Total</dt><dd>{result.totalLabel}</dd></div>
              {result.depositPercent > 0 && result.depositPercent < 100 && (
                <div><dt>Deposit to start ({result.depositPercent}%)</dt><dd>{result.depositLabel}</dd></div>
              )}
            </dl>
            <p className="pdLead">
              {result.needsSetup
                ? "Next, we’ll set up your client portal and email you there — your deposit invoice will be waiting. Work begins as soon as it lands."
                : "Your deposit invoice is in your client portal. Work begins as soon as it lands."}
            </p>
            <div className="pdActions">
              <a className="pdBtn pdBtnGhost" href={pdfHref} target="_blank" rel="noopener noreferrer">Save a PDF</a>
              {result.needsSetup
                ? <button type="button" className="pdBtn" onClick={() => window.location.reload()}>Done</button>
                : <a className="pdBtn" href={result.portalPath}>Pay the deposit</a>}
            </div>
          </div>
        ) : (
          <form onSubmit={approve} noValidate>
            <h2 id="approve-title" className="pdTitle">{phases ? "Approve phases" : "Approve proposal"}</h2>
            <p className="pdLead">
              {phases ? "Tick the phases you’d like to go ahead with. Each phase is paid on its own terms — we’ll send you its estimate next. "
                : needsTier ? "Choose your option, add any extras, and approve. " : ""}
              We’ll record the date and time and keep a copy of exactly what you approved.
            </p>

            {phases && (
              <fieldset className="pdGroup">
                <legend className="pdLabel">Phases <span className="pdReq">At least one</span></legend>
                <div className="pdExtras">
                  {phases.map((ph, i) => {
                    const on = picked.includes(ph.name);
                    return (
                      <label key={ph.name} className={`pdExtra${on ? " pdOn" : ""}`}>
                        <input type="checkbox" checked={on}
                          onChange={(e) => setPicked((cur) => phases.map((p) => p.name).filter((n) => (n === ph.name ? e.target.checked : cur.includes(n))))} />
                        <span className="pdExtraText">
                          <span className="pdExtraName">Phase {i + 1}: {ph.name}{ph.timeline ? ` · ${ph.timeline}` : ""}</span>
                          <span className="pdExtraDesc">{ph.terms ? `Payment terms: ${ph.terms}` : "Payment terms to follow"}</span>
                        </span>
                        <span className="pdExtraPrice">
                          {ph.range ? rangeLabel(ph.range.low, ph.range.high, money) : ph.total_cents > 0 || !ph.monthly_cents ? money(ph.total_cents) : ""}
                          {!ph.range && ph.monthly_cents > 0 ? `${ph.total_cents > 0 ? " + " : ""}${money(ph.monthly_cents)}/month` : ""}
                        </span>
                      </label>
                    );
                  })}
                </div>
              </fieldset>
            )}

            {needsTier && (
              <fieldset className="pdGroup">
                <legend className="pdLabel">Choose your option <span className="pdReq">Required</span></legend>
                <div className="pdOptions">
                  {choices!.tiers.map((t, i) => (
                    <label key={t.name} className={`pdOption${tier === t.name ? " pdOn" : ""}`}>
                      <input type="radio" name="approve-tier" checked={tier === t.name} onChange={() => setTier(t.name)} />
                      <span className="pdOptionKicker">Option {i + 1}</span>
                      <span className="pdOptionName">{t.name}</span>
                      <span className="pdOptionPrice">{t.monthly_cents ? [t.total_cents > t.monthly_cents ? money(t.total_cents - t.monthly_cents) : "", `${money(t.monthly_cents)}/month`].filter(Boolean).join(" + ") : money(t.total_cents)}</span>
                    </label>
                  ))}
                </div>
              </fieldset>
            )}

            {!!choices?.extras.length && (
              <fieldset className="pdGroup">
                <legend className="pdLabel">Add extras <span className="pdHint">optional</span></legend>
                <div className="pdExtras">
                  {choices.extras.map((x) => {
                    const on = extras.includes(x.id);
                    return (
                      <label key={x.id} className={`pdExtra${on ? " pdOn" : ""}`}>
                        <input type="checkbox" checked={on}
                          onChange={(e) => setExtras((cur) => (e.target.checked ? [...cur, x.id] : cur.filter((id) => id !== x.id)))} />
                        <span className="pdExtraText">
                          <span className="pdExtraName">{x.label}</span>
                          {x.description && <span className="pdExtraDesc">{x.description.replace(/\s*\/\s*mo(nth)?\.?\s*$/i, "")}</span>}
                        </span>
                        <span className="pdExtraPrice">+ {money(x.amount_cents)}{x.monthly ? "/month" : ""}</span>
                      </label>
                    );
                  })}
                </div>
              </fieldset>
            )}

            {!phases && <div className="pdTotal" aria-live="polite">
              <div>
                <span>{ranged ? "Price range" : "Your total"}</span>
                <strong>{totalText ?? "Choose an option"}</strong>
              </div>
              {!rangeOf && !!monthly && !!project && project > 0 && (
                <div>
                  <span>Monthly, billed once it starts</span>
                  <strong>{money(monthly)}/month</strong>
                </div>
              )}
              {deposit !== null && payChoice !== "over_time" && (
                <div>
                  <span>Deposit to start ({depositPercent}%)</span>
                  <strong>{money(deposit)}</strong>
                </div>
              )}
            </div>}

            {payOverTime && (
              <fieldset className="pdGroup">
                <legend className="pdLabel">How would you like to pay? <span className="pdReq">Required</span></legend>
                <div className="pdOptions">
                  <label className={`pdOption${payChoice === "now" ? " pdOn" : ""}`}>
                    <input type="radio" name="approve-pay" checked={payChoice === "now"} onChange={() => setPayChoice("now")} />
                    <span className="pdOptionName">Pay now</span>
                    <span className="pdExtraDesc">{deposit !== null ? `${depositPercent}% deposit (${money(deposit)}) invoiced when you approve; the rest later.` : "Invoiced in full when you approve."}</span>
                  </label>
                  <label className={`pdOption${payChoice === "over_time" ? " pdOn" : ""}`}>
                    <input type="radio" name="approve-pay" checked={payChoice === "over_time"} onChange={() => setPayChoice("over_time")} />
                    <span className="pdOptionName">Pay over time</span>
                    <span className="pdExtraDesc">Split it into payments. Lauren sets up the plan with you, then sends your invoice.</span>
                  </label>
                </div>
              </fieldset>
            )}

            <div className="pdFields">
              <label className="pdField">
                <span>Full name</span>
                <input value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" required />
              </label>
              <label className="pdField">
                <span>Email <em>for your receipt</em></span>
                <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" required />
              </label>
            </div>

            <label className="pdAgree">
              <input type="checkbox" checked={agreed} onChange={(e) => setAgreed(e.target.checked)} />
              <span>
                {phases
                  ? `I approve ${picked.length === 1 ? "this phase" : "these phases"} (each invoiced only after I accept its estimate) and agree to`
                  : ranged
                  ? `I approve this proposal${totalText ? ` at ${totalText}` : ""} (the final price comes in an estimate I accept before anything is invoiced) and agree to`
                  : `I approve this proposal${total !== null ? ` for ${money(total)}` : ""} and agree to`}
                {termsUrl
                  ? <> the <a href={termsUrl} target="_blank" rel="noopener noreferrer">terms of engagement</a>.</>
                  : " the scope and pricing set out in it."}
              </span>
            </label>

            {error && <p className="pdError" role="alert">{error}</p>}

            <div className="pdActions">
              <button type="button" className="pdBtn pdBtnGhost" onClick={() => setOpen(false)} disabled={busy}>Cancel</button>
              <button type="submit" className="pdBtn" disabled={busy || !ready}>
                {busy ? "Approving…" : phases ? (picked.length ? `Approve ${picked.length === 1 ? "phase" : `${picked.length} phases`}` : "Tick a phase first")
                  : needsTier && !tier ? "Choose an option first" : payOverTime && !payChoice ? "Choose how to pay" : "Approve proposal"}
              </button>
            </div>
          </form>
        )}
      </ClientDialog>
    </>
  );
}
