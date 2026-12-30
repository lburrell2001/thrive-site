// A client's choice of tier and extras on an estimate (migration 061): the
// selection cleaned against the lines, and its total as the page shows it.

import { amountText, defaultSelection, estimateTotal, formatLineMoney, hasRange, rangeText, rangeTotals, selectLines, splitTotals, type LineItem, type LineSelection } from './lineItems';

/** For Lauren, once accepted: the monthly services the invoice leaves out, or ''. */
export function monthlyToStart(lines: LineItem[], selection?: Partial<LineSelection> | null): string {
  const { oneTime, monthly } = splitTotals(lines, selection);
  return monthly > 0 && oneTime > 0
    ? `The invoice is for the project only. The monthly services (${formatLineMoney(monthly)}/month) aren’t billed yet: when they start, add a ${formatLineMoney(monthly)} invoice to the project and make it recurring.` : '';
}

export function choiceTotal(lines: LineItem[], selection?: Partial<LineSelection> | null) {
  const sel = defaultSelection(lines, selection);
  const split = splitTotals(lines, sel);
  // A price range (migration 063): "$4,000 – $7,500"; total_cents is the low end.
  const ranged = hasRange(selectLines(lines, sel));
  const ends = ranged ? rangeTotals(lines, sel) : null;
  const label = ends ? rangeText(ends.low, ends.high) : split.monthly ? amountText(split.oneTime, split.monthly) : formatLineMoney(split.oneTime);
  // total_cents is the project's; monthly services are beside it (103).
  return { selection: sel, total_cents: estimateTotal(lines, sel), split, label, ranged };
}
