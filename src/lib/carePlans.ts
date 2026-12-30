// Care plans, website retainers and hosted platforms (migration 103). Pure:
// the line parser, the estimate builder, the proposal Pricing tab and the
// price list drawer share these rules.
//
//   * A Website Retainer includes the Basic care plan, so the two don't belong
//     on the same estimate (or in the same option of one).
//   * The nonprofit discount comes off care plans and retainers with a monthly
//     line of its own; other monthly services aren't discounted.
//   * A hosted website's platform (Wix, Squarespace, Shopify, or one typed in)
//     goes in the line's description.

export const RETAINER_CATEGORY = 'Website Retainers';

export const isRetainer = (name: string) => /^website retainer\b/i.test(name.trim());
export const isBasicCare = (name: string) => /^care plan\s*[–—-]\s*basic\b/i.test(name.trim());
export const isCareOrRetainer = (name: string) => isRetainer(name) || /^care plan\b/i.test(name.trim());

/**
 * The Basic care plans a retainer on the same estimate already covers (their
 * indexes). Options are apart: a retainer in one and Basic care in another is fine.
 */
export function coveredCare(lines: { name: string; tier?: string | null }[]): number[] {
  const retainers = lines.filter((l) => isRetainer(l.name));
  return lines.flatMap((l, i) => (isBasicCare(l.name) && retainers.some((r) => !r.tier || !l.tier || r.tier === l.tier) ? [i] : []));
}

// ── Hosted platforms ─────────────────────────────────────────────────────────

export const PLATFORMS = ['Wix', 'Squarespace', 'Shopify'] as const;
const EITHER = /\bWix or Squarespace\b/g;

/** A typed platform name, safe for a line's description. */
export const cleanPlatform = (name: string) => name.replace(/[|:\t\r\n~]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 40);

/** The description with the platform in it: "Wix: Monthly check…", or in place of "Wix or Squarespace". */
export function onPlatform(description: string, platform: string): string {
  if (!platform) return description;
  if (description.includes('Wix or Squarespace')) return description.replace(EITHER, platform);
  return description ? `${platform}: ${description}` : `On ${platform}`;
}

/** The platform a line was added with, read back from its description ('' = none). */
export function platformOf(catalogDescription: string, lineDescription: string): string {
  const line = lineDescription.replace(/\s*\/\s*mo(nth)?\.?\s*$/i, '').replace(/^~/, '').trim();
  const at = catalogDescription.indexOf('Wix or Squarespace');
  if (at >= 0) {
    const after = catalogDescription.slice(at + 'Wix or Squarespace'.length).split('Wix or Squarespace')[0];
    if (line.slice(0, at) !== catalogDescription.slice(0, at)) return '';
    const end = after ? line.indexOf(after, at) : line.length;
    const found = end > at ? line.slice(at, end) : '';
    return found.length <= 40 && found !== 'Wix or Squarespace' ? found : '';
  }
  const tail = `: ${catalogDescription.trim()}`;
  return catalogDescription.trim() && line.endsWith(tail) && line.length - tail.length <= 40 ? line.slice(0, -tail.length) : '';
}

/** Items written for Wix or Squarespace features ("Wix Bookings…") are only offered on those two. */
export function onThisPlatform(description: string, platform: string): boolean {
  if (platform === 'Wix' || platform === 'Squarespace') return true;
  return !/\b(wix|squarespace)\b/i.test(description.replace(EITHER, ''));
}
