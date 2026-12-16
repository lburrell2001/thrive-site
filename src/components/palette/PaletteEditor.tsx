'use client';

// The color palette picker (migration 088), shared by the portal's Color
// Palettes page, the admin Client tab card and the questionnaire "Color
// palette" question. A strip of swatches; tapping one opens its picker (the
// device's own color picker, a hex box, a name) with one-tap ideas (lighter,
// darker, opposite…) to build out a palette. PaletteView is the read-only strip.

import { useState } from 'react';
import {
  MAX_NAME, MAX_SWATCHES, STARTER_COLORS, cleanHex, ideasFrom, inkOn, type Swatch,
} from '@/lib/colorPalettes';
import s from './palette.module.css';

export function PaletteView({ colors, size = 'md', empty = 'No colors yet' }: { colors: Swatch[]; size?: 'sm' | 'md'; empty?: string }) {
  if (!colors.length) return <p className={s.empty}>{empty}</p>;
  return (
    <ul className={`${s.strip} ${size === 'sm' ? s.stripSm : ''}`} aria-label="Color palette">
      {colors.map((c, k) => (
        <li key={`${c.hex}-${k}`} className={s.swatch} style={{ background: c.hex, color: inkOn(c.hex) }} title={c.name ? `${c.name} ${c.hex}` : c.hex}>
          {size === 'md' && (
            <span className={s.label}>
              {c.name && <span className={s.name}>{c.name}</span>}
              <span className={s.hex}>{c.hex}</span>
            </span>
          )}
        </li>
      ))}
    </ul>
  );
}

export default function PaletteEditor({ value, onChange, disabled, idPrefix = 'pal' }: {
  value: Swatch[];
  onChange: (next: Swatch[]) => void;
  disabled?: boolean;
  idPrefix?: string;
}) {
  const [sel, setSel] = useState<number | null>(value.length ? 0 : null);
  const [hexDraft, setHexDraft] = useState<string | null>(null);
  const current = sel !== null && sel < value.length ? value[sel] : null;

  if (disabled) return <PaletteView colors={value} />;

  const set = (k: number, patch: Partial<Swatch>) => onChange(value.map((c, i) => (i === k ? { ...c, ...patch } : c)));
  const add = (hex?: string) => {
    if (value.length >= MAX_SWATCHES) return;
    const used = new Set(value.map((c) => c.hex));
    const next = hex ?? STARTER_COLORS.find((x) => !used.has(x)) ?? '#808080';
    onChange([...value, { hex: next, name: '' }]);
    setSel(value.length);
    setHexDraft(null);
  };
  const remove = (k: number) => {
    onChange(value.filter((_, i) => i !== k));
    setSel(value.length > 1 ? Math.max(0, k - 1) : null);
    setHexDraft(null);
  };
  const move = (k: number, by: -1 | 1) => {
    const to = k + by;
    if (to < 0 || to >= value.length) return;
    const next = [...value];
    [next[k], next[to]] = [next[to], next[k]];
    onChange(next);
    setSel(to);
  };

  return (
    <div className={s.editor}>
      <div className={s.strip} role="listbox" aria-label="Your colors">
        {value.map((c, k) => (
          <button key={k} type="button" role="option" aria-selected={sel === k}
            className={`${s.swatch} ${s.swatchBtn} ${sel === k ? s.swatchOn : ''}`}
            style={{ background: c.hex, color: inkOn(c.hex) }}
            onClick={() => { setSel(k); setHexDraft(null); }}
            aria-label={`${c.name || 'Color'} ${c.hex}${sel === k ? ', editing' : ''}`}>
            <span className={s.label}>
              {c.name && <span className={s.name}>{c.name}</span>}
              <span className={s.hex}>{c.hex}</span>
            </span>
          </button>
        ))}
        {value.length < MAX_SWATCHES && (
          <button type="button" className={s.addTile} onClick={() => add()} aria-label="Add a color">
            <span aria-hidden style={{ fontSize: 26, lineHeight: 1 }}>+</span>
            <span>Add a color</span>
          </button>
        )}
      </div>

      {current && sel !== null && (
        <div className={s.panel}>
          <div className={s.pickRow}>
            <label className={s.picker} style={{ background: current.hex }}>
              <input type="color" value={current.hex.toLowerCase()} aria-label="Pick the color"
                onChange={(e) => { set(sel, { hex: cleanHex(e.target.value) ?? current.hex }); setHexDraft(null); }} />
              <span style={{ color: inkOn(current.hex) }}>Tap to pick</span>
            </label>
            <div className={s.fields}>
              <label className={s.field} htmlFor={`${idPrefix}-hex`}>
                Hex code
                <input id={`${idPrefix}-hex`} className={s.input} value={hexDraft ?? current.hex} maxLength={7} spellCheck={false} autoCapitalize="characters"
                  onChange={(e) => { setHexDraft(e.target.value); const h = cleanHex(e.target.value); if (h && e.target.value.replace('#', '').length === 6) set(sel, { hex: h }); }}
                  onBlur={() => { const h = cleanHex(hexDraft ?? ''); if (h) set(sel, { hex: h }); setHexDraft(null); }} />
              </label>
              <label className={s.field} htmlFor={`${idPrefix}-name`}>
                Name (optional)
                <input id={`${idPrefix}-name`} className={s.input} value={current.name} maxLength={MAX_NAME} placeholder="e.g. Sunset Orange"
                  onChange={(e) => set(sel, { name: e.target.value })} />
              </label>
            </div>
          </div>

          {value.length < MAX_SWATCHES && (
            <div className={s.ideas}>
              <span className={s.ideasLabel}>Add one that goes with it:</span>
              {ideasFrom(current.hex).map((i) => (
                <button key={i.label} type="button" className={s.idea} onClick={() => add(i.hex)} title={`Add ${i.hex}`}>
                  <span className={s.ideaDot} style={{ background: i.hex }} aria-hidden />{i.label}
                </button>
              ))}
            </div>
          )}

          <div className={s.actions}>
            <button type="button" className={s.small} disabled={sel === 0} onClick={() => move(sel, -1)} aria-label="Move left">← Move</button>
            <button type="button" className={s.small} disabled={sel === value.length - 1} onClick={() => move(sel, 1)} aria-label="Move right">Move →</button>
            <button type="button" className={`${s.small} ${s.remove}`} onClick={() => remove(sel)}>Remove this color</button>
          </div>
        </div>
      )}
      {!value.length && <p className={s.empty}>Tap “Add a color” to start. You can pick any color, or type a hex code if you have one.</p>}
    </div>
  );
}
