// The estimate as the client sees it, on its own page (/e/…) and inside a
// proposal (/p/…). Takes the rows already collapsed for the client
// (estimateForClientPdf), so nothing hidden reaches the page.
//
// Tiers and extras (migration 061), laid out to read (Dec 2026): a colour
// card per option to compare totals, the lines every option includes, then one
// colour-coded box per option (its lines and its own add-ons), then extras that
// go with any option. With `choose`, the options are radio buttons (and the
// cards pick too) and the extras checkboxes (the estimate page, before accepting).
//
// Phases (migration 062): each phase with its payment terms, its lines and its
// subtotal, and no grand total. With `approve`, each phase has a checkbox (the
// estimate page, before approving).

import { amountText, clientRows, formatLineMoney, hasChoices, hasRange, isPhased, lineAmount, rangeText, rangeTotals, matrixCellText, splitTotals, standardNote, tierMatrix, tierSections, type LineItem, type LineSelection } from '@/lib/lineItems';
import { estimateTermsLine, optionTotals, phaseGroups, PHASES_NOTE, TIERS_NOTE, type InvoiceForPDF } from '@/lib/invoicePDF';

export type EstimateApprove = { phases: string[]; onToggle: (phase: string, on: boolean) => void };

export type EstimateChoose = {
  selection: LineSelection;
  onTier: (tier: string) => void;
  onExtra: (source: number, on: boolean) => void;
};

const day = (s: string) => new Date(`${s.slice(0, 10)}T12:00:00`).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' });
const stripMo = (d: string) => d.replace(/\s*\/\s*mo(nth)?\.?\s*$/i, '');

/** "$1,250", "$100/month", "$1,250 + $100/month": the headline figure for a footer. */
export function estimateTotalLabel(pdf: InvoiceForPDF): string {
  // Phases have no grand total.
  if (isPhased(pdf.line_items ?? [])) return phasesLabel(pdf);
  // A price range (migration 063): "$4,000 – $7,500".
  if (!hasChoices(pdf.line_items ?? []) && hasRange(pdf.line_items ?? [])) {
    const ends = rangeTotals(pdf.line_items ?? []);
    return rangeText(ends.low, ends.high);
  }

  // With choices the rows can't be re-added (discounts follow the choice): the saved total is the default or chosen one.
  if (hasChoices(pdf.line_items ?? []) && !pdf.split) return formatLineMoney(pdf.amount_cents);
  const split = pdf.split ?? splitTotals(pdf.line_items ?? []);
  return split.monthly ? amountText(split.oneTime, split.monthly) : formatLineMoney(split.oneTime);
}

/** "3 phases", for where a total would go. */
export function phasesLabel(pdf: InvoiceForPDF): string {
  const n = new Set((pdf.line_items ?? []).map((r) => r.phase).filter(Boolean)).size;
  return `${n} phase${n === 1 ? '' : 's'}`;
}

function Phases({ pdf, approve }: { pdf: InvoiceForPDF; approve?: EstimateApprove }) {
  const groups = phaseGroups(clientRows(pdf.line_items ?? [], false));
  const approved = pdf.selection?.phases;
  return (<>
    {groups.map((g, n) => {
      const on = approve ? approve.phases.includes(g.name) : !!approved?.includes(g.name);
      return (
        <section key={g.name} className={`estimateSection estimatePhase${on ? ' estimateOptionOn' : ''}`}>
          <h2 className="estimateSectionHead estimatePhaseHead">
            {approve ? (
              <label className="estimatePick">
                <input type="checkbox" checked={on} onChange={(e) => approve.onToggle(g.name, e.target.checked)} />
                <span>Phase {n + 1}: {g.name}{g.timeline ? ` · ${g.timeline}` : ''}</span>
              </label>
            ) : <span>Phase {n + 1}: {g.name}{g.timeline ? ` · ${g.timeline}` : ''}{approved ? (on ? ' — approved' : '') : ''}</span>}
          </h2>
          <ul className="estimateRows">
            {(pdf.line_items ?? []).filter((r) => r.phase === g.name).map((r, i) => <Row key={i} r={r} showStandard={pdf.show_standard !== false} />)}
          </ul>
          <div className="estimatePhaseFoot">
            <span className="estimatePhaseTerms">{g.terms ? <>Payment terms: <strong>{g.terms}</strong></> : 'Payment terms to follow'}</span>
            <strong className="estimatePhaseTotal">{g.ranged ? rangeText(g.low, g.high) : amountText(g.oneTime, g.monthly)}</strong>
          </div>
        </section>
      );
    })}
  </>);
}

function Row({ r, control, showStandard = true }: { r: LineItem; control?: React.ReactNode; showStandard?: boolean }) {
  // Partner pricing (079): "Standard $650 · Partner $450".
  const reference = showStandard ? standardNote(r) : null;
  return (
    <li className={control ? 'estimateRowChoice' : undefined}>
      {control}
      <div>
        <strong>{r.name}{r.range ? <span className="estimateTierTag">{r.range === 'low' ? 'Low end' : 'High end'}</span> : null}{r.optional && !control ? <span className="estimateTag"> Optional</span> : null}</strong>
        {reference && <p className="estimateReference">{reference}</p>}
        {stripMo(r.description) && <p>{stripMo(r.description)}</p>}
      </div>
      <span>{lineAmount(r)}</span>
    </li>
  );
}

export function EstimatePaper({ pdf, clientName, choose, totalLabel, approve }: {
  pdf: InvoiceForPDF; clientName: string | null;
  /** Phases: the client can still tick the phases they approve. */
  approve?: EstimateApprove;
  /** The client can still pick an option and extras. */
  choose?: EstimateChoose;
  /** The live total for the current choice. */
  totalLabel?: string;
}) {
  const rows = pdf.line_items ?? [];
  const phased = isPhased(rows);
  const choices = hasChoices(rows);
  const split = choices ? pdf.split ?? { oneTime: pdf.amount_cents, monthly: 0 } : splitTotals(rows);
  const options = choices ? optionTotals(pdf) : [];
  const picked = choose?.selection ?? pdf.selection ?? null;
  return (
    <article className="estimatePaper">
      <header className="estimateHead">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/new-thrive/logo.png" alt="Thrive Creative Studios" className="estimateLogo" />
        <h1 className="estimateKind">Estimate</h1>
      </header>

      <div className="estimateMeta">
        <div>
          {clientName && <><span>Prepared for</span><strong>{clientName}</strong></>}
          {pdf.project_name && <><span>Project</span><strong>{pdf.project_name}</strong></>}
        </div>
        <div className="estimateMetaRight">
          <span>Estimate</span><strong>{pdf.invoice_number}</strong>
          <span>Date</span><strong>{day(pdf.invoice_date)}</strong>
          {pdf.due_date && <><span>Good until</span><strong>{day(pdf.due_date)}</strong></>}
        </div>
      </div>

      {phased ? <Phases pdf={pdf} approve={approve} /> : !choices ? (
        <ul className="estimateRows">
          {rows.map((r, i) => <Row key={i} r={r} showStandard={pdf.show_standard !== false} />)}
        </ul>
      ) : (() => {
        const sec = tierSections(rows);
        const totalOf = (tier: string) => { const o = options.find((x) => x.tier === tier); return o ? o.label ?? formatLineMoney(o.total_cents) : ''; };
        // An extra: a tick box while choosing (an option's own add-ons only once that option is picked).
        const extra = (r: LineItem, i: number, forTier?: string) => {
          const src = r.source ?? -1;
          const ticked = !!picked?.optional.includes(src);
          const open = !forTier || picked?.tier === forTier;
          return (
            <Row key={i} r={r} showStandard={pdf.show_standard !== false} control={choose ? (
              <input type="checkbox" className="estimateTick" aria-label={`Add ${r.name}`} checked={ticked && open} disabled={!open}
                title={open ? undefined : `Choose ${forTier} to add this`} onChange={(e) => choose.onExtra(src, e.target.checked)} />
            ) : pdf.selection ? <span className="estimateTickMark" aria-label={ticked ? 'Added' : 'Not added'}>{ticked ? '✓' : '–'}</span> : undefined} />
          );
        };
        return (<>
          {sec.options.length > 0 && (() => {
            // The options side by side first: every item down the side, each option's price across, totals at the foot.
            const m = tierMatrix(rows);
            const col = (n: number) => ({ '--tier': m.tiers[n].color.bg, '--tier-fg': m.tiers[n].color.fg } as React.CSSProperties);
            const cell = (c: (typeof m.rows)[number]['cells'][number], plus = false) => (
              <>{matrixCellText(c, plus)}{c?.note ? <small>{c.note}</small> : null}</>
            );
            return (
              <section className="estimateMatrixWrap" aria-label="Your options side by side">
                <h2 className="estimateBlockTitle">{choose ? 'Compare and choose an option' : 'Your options'}</h2>
                <div className="estimateMatrixScroll">
                  <table className="estimateMatrix">
                    <thead>
                      <tr>
                        <th scope="col"><span className="estimateMatrixCorner">What’s included</span></th>
                        {m.tiers.map((t) => {
                          const on = picked?.tier === t.tier;
                          const inner = (<><small>Option {t.n + 1}</small><strong>{t.tier}</strong><span>{totalOf(t.tier)}</span></>);
                          return (
                            <th key={t.tier} scope="col" style={col(t.n)} className={on ? 'estimateMatrixOn' : undefined}>
                              {choose
                                ? <button type="button" role="radio" aria-checked={on} onClick={() => choose.onTier(t.tier)}>{inner}<em>{on ? 'Chosen ✓' : 'Choose'}</em></button>
                                : <div>{inner}{on && pdf.selection ? <em>Chosen ✓</em> : null}</div>}
                            </th>
                          );
                        })}
                      </tr>
                    </thead>
                    <tbody>
                      {m.rows.map((r, i) => (
                        <tr key={i} className={r.everyOption ? 'estimateMatrixEvery' : undefined}>
                          <th scope="row">{r.label}</th>
                          {r.cells.map((c, n) => <td key={n} style={col(n)} className={c ? undefined : 'estimateMatrixNone'}>{cell(c)}</td>)}
                        </tr>
                      ))}
                      <tr className="estimateMatrixTotal">
                        <th scope="row">Total</th>
                        {m.tiers.map((t) => <td key={t.tier} style={col(t.n)}>{totalOf(t.tier)}</td>)}
                      </tr>
                      {m.addOns.length > 0 && (
                        <tr className="estimateMatrixSection"><th scope="row" colSpan={m.tiers.length + 1}>Optional add-ons <small>— not in the totals above</small></th></tr>
                      )}
                      {m.addOns.map((r, i) => (
                        <tr key={`a${i}`}>
                          <th scope="row">{r.label}</th>
                          {r.cells.map((c, n) => <td key={n} style={col(n)} className={c ? undefined : 'estimateMatrixNone'}>{cell(c, true)}</td>)}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <p className="estimateMatrixHint">The full breakdown of each option, with what every item includes, follows below.</p>
              </section>
            );
          })()}

          {sec.options.length > 0 && <h2 className="estimateBlockTitle estimateBreakdownTitle">The breakdown</h2>}

          {sec.shared.length > 0 && (
            <section className="estimateGroup estimateGroupShared">
              <h2 className="estimateGroupHead"><span>{sec.options.length ? 'Included in every option' : 'Included'}</span></h2>
              <ul className="estimateRows">{sec.shared.map((r, i) => <Row key={i} r={r} showStandard={pdf.show_standard !== false} />)}</ul>
            </section>
          )}

          {sec.options.map((o) => {
            const on = picked?.tier === o.tier;
            const dim = !!picked?.tier && !on;
            return (
              <section key={o.tier} className={`estimateGroup${on ? ' estimateGroupOn' : ''}${dim ? ' estimateGroupDim' : ''}`}
                style={{ '--tier': o.color.bg, '--tier-fg': o.color.fg } as React.CSSProperties}>
                <h2 className="estimateGroupHead">
                  {choose ? (
                    <label className="estimatePick">
                      <input type="radio" name="estimate-option" checked={on} onChange={() => choose.onTier(o.tier)} />
                      <span>Option {o.n + 1}: {o.tier}</span>
                    </label>
                  ) : <span>Option {o.n + 1}: {o.tier}{on && pdf.selection ? ' — chosen' : ''}</span>}
                  <strong>{totalOf(o.tier)}</strong>
                </h2>
                {sec.shared.length > 0 && <p className="estimateGroupNote">Everything included in every option, plus:</p>}
                <ul className="estimateRows">{o.rows.map((r, i) => <Row key={i} r={r} showStandard={pdf.show_standard !== false} />)}</ul>
                {o.extras.length > 0 && (<>
                  <h3 className="estimateGroupSub">Add-ons for {o.tier}</h3>
                  <ul className="estimateRows">{o.extras.map((r, i) => extra(r, i, o.tier))}</ul>
                </>)}
              </section>
            );
          })}

          {sec.sharedExtras.length > 0 && (
            <section className="estimateGroup estimateGroupExtras">
              <h2 className="estimateGroupHead"><span>Optional extras</span><small>{sec.options.length ? 'Add to any option' : 'Add any of these'}</small></h2>
              <ul className="estimateRows">{sec.sharedExtras.map((r, i) => extra(r, i))}</ul>
            </section>
          )}
        </>);
      })()}

      {/* Tiers: no total until the client picks an option (then theirs) — just a line saying so. Phases: how they're paid. */}
      {options.length > 0 && !picked?.tier && <p className="estimateNotes">{TIERS_NOTE}</p>}
      {phased && <p className="estimateNotes">{PHASES_NOTE}</p>}
      {!phased && !(options.length > 0 && !picked?.tier) && <>
      <div className="estimateTotal">
        <span>{!choices && hasRange(rows) ? 'Price range' : choices ? (picked?.tier ? `${hasRange(rows) ? 'Price range' : split.monthly && split.oneTime ? 'One-time total' : split.monthly ? 'Monthly' : 'Total'} — ${picked.tier}` : hasRange(rows) ? 'Price range' : split.monthly && split.oneTime ? 'One-time total' : split.monthly ? 'Monthly' : 'Estimate total') : split.monthly && split.oneTime ? 'One-time total' : split.monthly ? 'Monthly' : 'Estimate total'}</span>
        <strong>{totalLabel ?? (hasRange(rows) ? estimateTotalLabel(pdf) : split.monthly && !split.oneTime ? amountText(0, split.monthly) : formatLineMoney(split.oneTime))}</strong>
      </div>
      {!hasRange(rows) && split.monthly > 0 && split.oneTime > 0 && (
        <div className="estimateTotal estimateTotalSub"><span>Monthly</span><strong>{formatLineMoney(split.monthly)}/month</strong></div>
      )}
      </>}
      {estimateTermsLine(pdf) && <p className="estimateTerms">{estimateTermsLine(pdf)}</p>}
      {pdf.notes?.trim() && <p className="estimateNotes">{pdf.notes.trim()}</p>}
    </article>
  );
}
