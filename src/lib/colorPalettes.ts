// Color palettes (migration 088): shared types and rules for the admin card,
// the portal page, the questionnaire "Color palette" question and the server.
// Pure — no server imports.
//
// Lauren either asks a client for a palette (kind 'request': they build one)
// or sends one for approval (kind 'proposal': they approve, decline, or make
// their own version — from hers or from scratch). Server: colorPaletteRepo.ts.

export type Swatch = { hex: string; name: string };

export type PaletteKind = 'request' | 'proposal';
/**
 * open: waiting on the client · approved: they approved Lauren's · declined:
 * they said no (with a reason) · submitted: they sent their own palette ·
 * accepted: Lauren accepted theirs. approved and accepted are final.
 */
export type PaletteStatus = 'open' | 'approved' | 'declined' | 'submitted' | 'accepted';

export const STATUS_LABEL: Record<PaletteStatus, string> = {
  open: 'Waiting on them',
  approved: 'Approved',
  declined: 'Declined',
  submitted: 'They sent a palette',
  accepted: 'Final',
};
export const isFinal = (s: PaletteStatus) => s === 'approved' || s === 'accepted';
/** Lauren has something to look at. */
export const needsLauren = (s: PaletteStatus) => s === 'declined' || s === 'submitted';

export type PaletteRound = {
  at: string;
  by: 'admin' | 'client';
  action: 'sent' | 'approved' | 'declined' | 'submitted' | 'accepted' | 'reopened';
  colors: Swatch[];
  note: string | null;
};

export type ColorPalette = {
  id: string;
  client_id: string;
  project_id: string | null;
  project_name: string | null;
  kind: PaletteKind;
  title: string;
  note: string | null;
  /** Lauren's palette (empty for a request until she sends one). */
  colors: Swatch[];
  /** What the client made, when they've sent one. */
  client_colors: Swatch[];
  client_note: string | null;
  decline_reason: string | null;
  status: PaletteStatus;
  history: PaletteRound[];
  responded_at: string | null;
  created_at: string;
  updated_at: string;
};

export const MAX_SWATCHES = 12;
export const MAX_NAME = 40;

/** "#abc", "abc", "#AABBCC" → "#AABBCC"; anything else → null. */
export function cleanHex(v: unknown): string | null {
  if (typeof v !== 'string') return null;
  let h = v.trim().replace(/^#/, '');
  if (/^[0-9a-f]{3}$/i.test(h)) h = h.split('').map((c) => c + c).join('');
  return /^[0-9a-f]{6}$/i.test(h) ? `#${h.toUpperCase()}` : null;
}

/** A palette from anything (client input, stored JSON): valid swatches only, at most 12. */
export function cleanSwatches(v: unknown): Swatch[] {
  if (!Array.isArray(v)) return [];
  const out: Swatch[] = [];
  for (const x of v) {
    if (!x || typeof x !== 'object') continue;
    const hex = cleanHex((x as Swatch).hex);
    if (!hex) continue;
    const name = typeof (x as Swatch).name === 'string' ? (x as Swatch).name.trim().slice(0, MAX_NAME) : '';
    out.push({ hex, name });
    if (out.length >= MAX_SWATCHES) break;
  }
  return out;
}

export function isSwatchList(v: unknown): v is Swatch[] {
  return Array.isArray(v) && v.length > 0 && v.every((x) => x && typeof x === 'object' && typeof (x as Swatch).hex === 'string' && !('path' in (x as object)));
}

/** "Sunset Orange #FD6100, #0A0A0A" for emails, texts, PDFs and Copy. */
export function paletteText(colors: Swatch[]): string {
  return colors.map((c) => (c.name ? `${c.name} ${c.hex}` : c.hex)).join(', ');
}

// ───────────────────────────────────────── color math (for the picker)

function rgb(hex: string): [number, number, number] {
  const h = (cleanHex(hex) ?? '#000000').slice(1);
  return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16)) as [number, number, number];
}
const toHex = (r: number, g: number, b: number) =>
  `#${[r, g, b].map((x) => Math.round(Math.min(255, Math.max(0, x))).toString(16).padStart(2, '0')).join('').toUpperCase()}`;

function luminance(hex: string) {
  const [r, g, b] = rgb(hex).map((c) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** WCAG contrast ratio between two colors. */
export function contrast(a: string, b: string) {
  const [x, y] = [luminance(a), luminance(b)].sort((m, n) => n - m);
  return (x + 0.05) / (y + 0.05);
}

/** Black or white, whichever reads better on this color. */
export function inkOn(hex: string) {
  return contrast(hex, '#0A0A0A') >= contrast(hex, '#FFFFFF') ? '#0A0A0A' : '#FFFFFF';
}

export function toHsl(hex: string): [number, number, number] {
  const [r, g, b] = rgb(hex).map((c) => c / 255);
  const max = Math.max(r, g, b), min = Math.min(r, g, b);
  const l = (max + min) / 2;
  if (max === min) return [0, 0, l * 100];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  const h = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [h * 60, s * 100, l * 100];
}

export function fromHsl(h: number, s: number, l: number) {
  const S = Math.min(100, Math.max(0, s)) / 100, L = Math.min(100, Math.max(0, l)) / 100;
  const k = (n: number) => (n + ((h % 360) + 360) % 360 / 30) % 12;
  const a = S * Math.min(L, 1 - L);
  const f = (n: number) => L - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
  return toHex(f(0) * 255, f(8) * 255, f(4) * 255);
}

/** One-tap ideas from a color, for clients building their own. */
export function ideasFrom(hex: string): { label: string; hex: string }[] {
  const [h, s, l] = toHsl(hex);
  return [
    { label: 'Lighter', hex: fromHsl(h, s, Math.min(95, l + 22)) },
    { label: 'Darker', hex: fromHsl(h, s, Math.max(8, l - 22)) },
    { label: 'Opposite', hex: fromHsl(h + 180, s, l) },
    { label: 'Neighbor', hex: fromHsl(h + 30, s, l) },
    { label: 'Softer', hex: fromHsl(h, Math.max(0, s - 35), l) },
  ];
}

/** A handful of starting colors for a blank palette. */
export const STARTER_COLORS = [
  '#E30585', '#FD6100', '#F5C400', '#0CF574', '#00A6A6', '#3943B7', '#9409CE', '#7A3E1D', '#0A0A0A', '#FFFFFF',
];
