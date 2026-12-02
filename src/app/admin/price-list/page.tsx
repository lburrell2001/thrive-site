'use client';

// Sales → Price list: every service, add-on and fee (migration 047), grouped by
// category. Add, edit, reorder, switch off; rules (requires / suggests) per
// item. The estimate and invoice builder's "Add from price list" reads it.
// Deleting an item that's been on an estimate or invoice switches it off instead.

import { useEffect, useMemo, useState } from 'react';
import p from '../proposals/proposals.module.css';
import w from '../crm/workspace.module.css';
import { apiGet, apiSend } from '../proposals/adminApi';
import { Toast, useToast } from '../proposals/Toast';
import {
  exportCatalog, priceLabel, PRICE_TYPE_LABEL, PRICE_TYPES,
  type Catalog, type PriceCategory, type PriceItem, type PriceType, type RuleType,
} from '@/lib/priceCatalog';
import pl from './priceList.module.css';
import { DEFAULT_PARTNER_RATES, RATE_LABELS, type PartnerRates } from '@/lib/partnerSocial';

type Data = Catalog & { ready: boolean; partner_rates?: PartnerRates; partner_ready?: boolean; nonprofit_percent?: number };

type ItemForm = {
  category_id: string; name: string; description: string; price: string; price_type: PriceType;
  hours: string; is_optional: boolean; is_active: boolean; unit: string; notes: string;
  /** Default payment terms: deposit %, blank = none. */
  deposit: string;
  /** Subcontractor pricing (079): the partner price, blank = same as standard; and partner-only. */
  partner: string;
  partnerOnly: boolean;
  /** Never discounted (080): rush fees, pass-through costs. */
  noDiscount: boolean;
};

const formFor = (item: PriceItem): ItemForm => ({
  category_id: item.category_id, name: item.name, description: item.description,
  price: item.price === null ? '' : String(item.price), price_type: item.price_type,
  hours: item.hours === null ? '' : String(item.hours), is_optional: item.is_optional,
  is_active: item.is_active, unit: item.unit ?? '', notes: item.notes,
  deposit: item.deposit_percent ? String(item.deposit_percent) : '',
  partner: item.partner_price === null || item.partner_price === undefined ? '' : String(item.partner_price),
  partnerOnly: !!item.partner_only,
  noDiscount: !!item.no_discount,
});

const blankForm = (category_id: string): ItemForm => ({
  category_id, name: '', description: '', price: '', price_type: 'flat', hours: '',
  is_optional: false, is_active: true, unit: '', notes: '', deposit: '', partner: '', partnerOnly: false, noDiscount: false,
});

function itemBody(f: ItemForm) {
  const num = (v: string) => (v.trim() === '' ? null : Number(v.replace(/[$,%]/g, '')));
  return {
    category_id: f.category_id,
    name: f.name.trim(),
    description: f.description.trim(),
    price: f.price_type === 'included' ? 0 : num(f.price),
    price_type: f.price_type,
    hours: f.price_type === 'hourly' ? (num(f.hours) ?? 1) : null,
    is_optional: f.is_optional,
    is_active: f.is_active,
    unit: f.unit.trim() || null,
    notes: f.notes,
    deposit_percent: (() => { const n = num(f.deposit); return n !== null && n > 0 && n < 100 ? n : null; })(),
    partner_price: f.price_type === 'included' || f.price_type === 'percent' ? null : num(f.partner),
    partner_only: f.partnerOnly,
    no_discount: f.noDiscount,
  };
}

/** "$450" for the partner column, or "—" when it's the standard price. */
function partnerLabel(item: PriceItem): string {
  if (item.partner_price === null || item.partner_price === undefined) return item.partner_only ? priceLabel(item) : '—';
  return priceLabel({ ...item, price: item.partner_price });
}

export default function PriceListPage() {
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState('');
  const [query, setQuery] = useState('');
  // "new:<category id>", an item id, or null.
  const [editing, setEditing] = useState<string | null>(null);
  const [editingCat, setEditingCat] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const { toast, show } = useToast();

  const load = () => apiGet<Data>('/api/price-list')
    .then(setData)
    .catch((e) => setError(e instanceof Error ? e.message : 'Could not load'));
  useEffect(() => { load(); }, []);

  const categories = useMemo(() => [...(data?.categories ?? [])].sort((a, b) => a.sort_order - b.sort_order), [data]);
  const q = query.trim().toLowerCase();

  async function run(body: Record<string, unknown>, done?: string): Promise<unknown> {
    setBusy(true);
    try {
      const res = await apiSend<unknown>('/api/price-list', 'POST', body);
      if (done) show(done);
      await load();
      return res;
    } catch (e) {
      show(e instanceof Error ? e.message : 'Could not save', 'error');
      return undefined;
    } finally {
      setBusy(false);
    }
  }

  function itemsOf(categoryId: string) {
    return (data?.items ?? []).filter((i) => i.category_id === categoryId).sort((a, b) => a.sort_order - b.sort_order);
  }

  async function move(kind: 'category' | 'item', list: { id: string }[], index: number, by: -1 | 1) {
    const to = index + by;
    if (to < 0 || to >= list.length) return;
    const ids = list.map((x) => x.id);
    [ids[index], ids[to]] = [ids[to], ids[index]];
    // Show it moved straight away.
    setData((d) => {
      if (!d) return d;
      const order = new Map(ids.map((id, i) => [id, (i + 1) * 10]));
      return kind === 'category'
        ? { ...d, categories: d.categories.map((c) => (order.has(c.id) ? { ...c, sort_order: order.get(c.id)! } : c)) }
        : { ...d, items: d.items.map((i) => (order.has(i.id) ? { ...i, sort_order: order.get(i.id)! } : i)) };
    });
    await run({ action: kind === 'category' ? 'reorder_categories' : 'reorder_items', ids });
  }

  async function removeItem(item: PriceItem) {
    if (!window.confirm(`Delete “${item.name}”? If it’s been on an estimate or invoice, it’s switched off instead.`)) return;
    const res = await run({ action: 'delete_item', id: item.id }) as { result?: string } | undefined;
    if (res?.result === 'deactivated') show(`“${item.name}” is on past estimates or invoices, so it was switched off instead.`);
    else if (res) show(`Deleted “${item.name}”.`);
    setEditing(null);
  }

  async function removeCategory(c: PriceCategory) {
    if (!window.confirm(`Delete the category “${c.name}”?`)) return;
    await run({ action: 'delete_category', id: c.id }, `Deleted “${c.name}”.`);
  }

  async function newCategory() {
    const name = window.prompt('Name the new category');
    if (!name?.trim()) return;
    await run({ action: 'create_category', category: { name: name.trim(), description: '' } }, `Added “${name.trim()}”.`);
  }

  function download() {
    if (!data) return;
    const blob = new Blob([exportCatalog(data)], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'thrive-price-list.md';
    a.click();
    URL.revokeObjectURL(url);
  }

  const activeCount = data?.items.filter((i) => i.is_active).length ?? 0;

  return (
    <div className={w.page}>
      <div className={w.head}>
        <div>
          <h1 className={w.title}>Price list</h1>
          <p className={w.sub}>
            Every service, add-on and fee. “Add from price list” in Estimates &amp; invoices inserts them; changing a price here never changes a saved estimate or invoice.
          </p>
        </div>
        <div className={w.headActions}>
          <button type="button" className={p.btn} onClick={download} disabled={!data?.items.length}>Export</button>
          <button type="button" className={p.btn} onClick={newCategory} disabled={!data?.ready || busy}>New category</button>
        </div>
      </div>

      {error && <p className={pl.error}>{error}</p>}
      {!data && !error && <p className={w.muted}>Loading…</p>}
      {data && !data.ready && (
        <div className={w.empty}>Run <code>supabase/migrations/047_price_catalog.sql</code> in Supabase to set up the price list.</div>
      )}

      {data?.ready && (
        <>
          <div className={pl.toolbar}>
            <input type="search" className={`${p.input} ${pl.search}`} placeholder="Search the price list" value={query}
              onChange={(e) => setQuery(e.target.value)} aria-label="Search the price list" />
            <span className={w.muted}>{activeCount} active item{activeCount === 1 ? '' : 's'} in {categories.length} categories</span>
          </div>

          <NonprofitCard percent={data.nonprofit_percent ?? 15} busy={busy}
            onSave={(percent) => run({ action: 'set_nonprofit_percent', percent }, 'Nonprofit discount saved.')} />
          <PartnerRatesCard rates={data.partner_rates ?? DEFAULT_PARTNER_RATES} busy={busy}
            onSave={(rates) => run({ action: 'set_partner_rates', rates }, 'Partner rates saved.')} />
          {data.partner_ready === false && (
            <p className={w.muted} style={{ margin: 0 }}>Run <code>supabase/migrations/079_partner_pricing.sql</code> to save partner prices and see the Partner services.</p>
          )}

          {categories.map((c, ci) => {
            const all = itemsOf(c.id);
            const items = q ? all.filter((i) => `${i.name} ${i.description} ${i.notes}`.toLowerCase().includes(q)) : all;
            if (q && !items.length) return null;
            return (
              <section key={c.id} className={`${w.card} ${pl.category}`}>
                {editingCat === c.id ? (
                  <CategoryForm category={c} busy={busy} onCancel={() => setEditingCat(null)}
                    onSave={async (name, description) => {
                      const ok = await run({ action: 'update_category', id: c.id, category: { name, description } }, 'Category saved.');
                      if (ok !== undefined) setEditingCat(null);
                    }} />
                ) : (
                  <div className={pl.catHead}>
                    <div>
                      <h2 className={pl.catTitle}>{c.name}{c.website_type && <span className={`${pl.badge} ${c.website_type === 'hosted' ? pl.badgeHosted : pl.badgeCode}`}>{c.website_type === 'hosted' ? 'Hosted platform' : 'Built from code'}</span>}</h2>
                      {c.description && <p className={pl.catNote}>{c.description}</p>}
                    </div>
                    <div className={pl.actions}>
                      {!q && <>
                        <button type="button" className={`${p.btn} ${p.btnSmall}`} aria-label={`Move ${c.name} up`} disabled={ci === 0 || busy} onClick={() => move('category', categories, ci, -1)}>↑</button>
                        <button type="button" className={`${p.btn} ${p.btnSmall}`} aria-label={`Move ${c.name} down`} disabled={ci === categories.length - 1 || busy} onClick={() => move('category', categories, ci, 1)}>↓</button>
                      </>}
                      <button type="button" className={`${p.btn} ${p.btnSmall}`} onClick={() => setEditingCat(c.id)}>Edit</button>
                      {all.length === 0 && <button type="button" className={`${p.btn} ${p.btnSmall} ${p.btnDanger}`} onClick={() => removeCategory(c)}>Delete</button>}
                    </div>
                  </div>
                )}

                <ul className={pl.items}>
                  {items.map((item, ii) => (
                    <li key={item.id} className={`${pl.item} ${item.is_active ? '' : pl.inactive}`}>
                      <div className={pl.itemRow}>
                        <div className={pl.itemMain}>
                          <strong>{item.name}</strong>
                          {item.is_optional && <span className={pl.badge}>Optional</span>}
                {item.partner_only && <span className={`${pl.badge} ${pl.badgePartner}`}>Partner only</span>}
                          {item.no_discount && <span className={pl.badge}>No discount</span>}
                          {!item.is_active && <span className={`${pl.badge} ${pl.badgeOff}`}>Off</span>}
                          {item.description && <span className={pl.itemDesc}>{item.description}</span>}
                          {item.notes && <span className={pl.itemNotes}>Note: {item.notes}</span>}
                        </div>
                        <span className={pl.prices}>
                          <span className={pl.price}>
                            <small>Standard</small>
                            {item.partner_only ? '—' : priceLabel(item)}{item.unit && !item.partner_only && <span className={w.muted}> / {item.unit}</span>}
                          </span>
                          <span className={`${pl.price} ${pl.pricePartner}`}>
                            <small>Partner</small>
                            {partnerLabel(item)}{item.unit && partnerLabel(item) !== '—' && <span className={w.muted}> / {item.unit}</span>}
                          </span>
                        </span>
                        <div className={pl.actions}>
                          {!q && <>
                            <button type="button" className={`${p.btn} ${p.btnSmall}`} aria-label={`Move ${item.name} up`} disabled={ii === 0 || busy} onClick={() => move('item', items, ii, -1)}>↑</button>
                            <button type="button" className={`${p.btn} ${p.btnSmall}`} aria-label={`Move ${item.name} down`} disabled={ii === items.length - 1 || busy} onClick={() => move('item', items, ii, 1)}>↓</button>
                          </>}
                          <button type="button" className={`${p.btn} ${p.btnSmall}`} onClick={() => setEditing(editing === item.id ? null : item.id)}>
                            {editing === item.id ? 'Close' : 'Edit'}
                          </button>
                        </div>
                      </div>
                      {editing === item.id && (
                        <ItemEditor key={item.id} item={item} catalog={data} categories={categories} busy={busy}
                          onCancel={() => setEditing(null)}
                          onSave={async (f) => {
                            const ok = await run({ action: 'update_item', id: item.id, item: itemBody(f) }, `Saved “${f.name.trim()}”.`);
                            if (ok !== undefined) setEditing(null);
                          }}
                          onDelete={() => removeItem(item)}
                          onRule={(body) => run(body)} />
                      )}
                    </li>
                  ))}
                </ul>

                {editing === `new:${c.id}` ? (
                  <ItemEditor catalog={data} categories={categories} busy={busy} categoryId={c.id}
                    onCancel={() => setEditing(null)}
                    onSave={async (f) => {
                      const ok = await run({ action: 'create_item', item: itemBody(f) }, `Added “${f.name.trim()}”.`);
                      if (ok !== undefined) setEditing(null);
                    }} />
                ) : (
                  !q && <button type="button" className={`${p.btn} ${p.btnSmall} ${pl.addItem}`} onClick={() => setEditing(`new:${c.id}`)}>+ Add item</button>
                )}
              </section>
            );
          })}
          {q && !categories.some((c) => itemsOf(c.id).some((i) => `${i.name} ${i.description} ${i.notes}`.toLowerCase().includes(q))) && (
            <div className={w.empty}>Nothing matches “{query.trim()}”.</div>
          )}
        </>
      )}
      <Toast toast={toast} />
    </div>
  );
}

function CategoryForm({ category, busy, onSave, onCancel }: {
  category: PriceCategory; busy: boolean; onSave: (name: string, description: string) => void; onCancel: () => void;
}) {
  const [name, setName] = useState(category.name);
  const [description, setDescription] = useState(category.description);
  return (
    <div className={pl.form}>
      <label><span className={p.label}>Category</span><input className={p.input} value={name} onChange={(e) => setName(e.target.value)} /></label>
      <label className={pl.full}>
        <span className={p.label}>Note (for you; shows in the price list drawer)</span>
        <textarea className={p.textarea} rows={2} value={description} onChange={(e) => setDescription(e.target.value)} />
      </label>
      <div className={pl.formActions}>
        <button type="button" className={`${p.btn} ${p.btnPrimary}`} disabled={!name.trim() || busy} onClick={() => onSave(name.trim(), description.trim())}>Save</button>
        <button type="button" className={p.btn} onClick={onCancel}>Cancel</button>
      </div>
    </div>
  );
}

function ItemEditor({ item, categoryId, catalog, categories, busy, onSave, onCancel, onDelete, onRule }: {
  item?: PriceItem; categoryId?: string; catalog: Catalog; categories: PriceCategory[]; busy: boolean;
  onSave: (f: ItemForm) => void; onCancel: () => void; onDelete?: () => void;
  onRule?: (body: Record<string, unknown>) => Promise<unknown>;
}) {
  const [f, setF] = useState<ItemForm>(() => (item ? formFor(item) : blankForm(categoryId!)));
  const [ruleType, setRuleType] = useState<RuleType>('suggests');
  const [ruleItem, setRuleItem] = useState('');
  const set = <K extends keyof ItemForm>(k: K, v: ItemForm[K]) => setF((x) => ({ ...x, [k]: v }));

  const needsPrice = f.price_type !== 'included';
  const priceNum = Number(f.price.replace(/[$,%]/g, ''));
  const priceOk = !needsPrice || (f.price.trim() !== '' && !Number.isNaN(priceNum) && (f.price_type !== 'percent' || (priceNum > 0 && priceNum <= 100)));
  const valid = f.name.trim() && !/[|]/.test(f.name + f.description) && priceOk;

  const rules = item ? catalog.rules.filter((r) => r.item_id === item.id) : [];
  const nameOf = (id: string) => catalog.items.find((i) => i.id === id)?.name ?? '—';
  const byCategory = categories.map((c) => ({ c, items: catalog.items.filter((i) => i.category_id === c.id && i.id !== item?.id).sort((a, b) => a.sort_order - b.sort_order) }));

  return (
    <div className={pl.form}>
      <label className={pl.full}><span className={p.label}>Name</span><input className={p.input} value={f.name} onChange={(e) => set('name', e.target.value)} autoFocus={!item} /></label>
      <label className={pl.full}><span className={p.label}>Description</span><input className={p.input} value={f.description} onChange={(e) => set('description', e.target.value)} /></label>
      <label>
        <span className={p.label}>Category</span>
        <select className={p.select} value={f.category_id} onChange={(e) => set('category_id', e.target.value)}>
          {categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
      </label>
      <label>
        <span className={p.label}>Price type</span>
        <select className={p.select} value={f.price_type} onChange={(e) => set('price_type', e.target.value as PriceType)}>
          {PRICE_TYPES.map((t) => <option key={t} value={t}>{PRICE_TYPE_LABEL[t]}</option>)}
        </select>
      </label>
      {needsPrice && (
        <label>
          <span className={p.label}>{f.price_type === 'hourly' ? 'Rate per hour ($)' : f.price_type === 'monthly' ? 'Price per month ($)' : f.price_type === 'percent' ? 'Percent off (1–100)' : 'Price ($)'}</span>
          <input className={p.input} inputMode="decimal" value={f.price} onChange={(e) => set('price', e.target.value)} />
        </label>
      )}
      {f.price_type === 'percent' && (
        <p className={pl.full} style={{ margin: 0, fontSize: 12.5, color: '#6b6b6b' }}>Takes this share off the one-time total of the estimate or invoice (monthly charges aren’t discounted), and updates when items change. Not offered in proposal pricing.</p>
      )}
      {f.price_type === 'hourly' && (
        <label><span className={p.label}>Hours</span><input className={p.input} inputMode="decimal" value={f.hours} placeholder="1" onChange={(e) => set('hours', e.target.value)} /></label>
      )}
      {needsPrice && f.price_type !== 'percent' && (
        <label>
          <span className={p.label}>{f.partnerOnly ? 'Partner price is the price above' : f.price_type === 'hourly' ? 'Partner rate per hour ($)' : 'Partner price ($)'}</span>
          <input className={p.input} inputMode="decimal" value={f.partner} placeholder="Blank = standard price" disabled={f.partnerOnly}
            onChange={(e) => set('partner', e.target.value)} />
        </label>
      )}
      <label>
        <span className={p.label}>Per unit (gets a quantity box)</span>
        <input className={p.input} value={f.unit} placeholder="e.g. page, slide" onChange={(e) => set('unit', e.target.value)} />
      </label>
      <label>
        <span className={p.label}>Default payment terms (% up front)</span>
        <input className={p.input} inputMode="decimal" value={f.deposit} placeholder="e.g. 50 — blank for none" onChange={(e) => set('deposit', e.target.value)} />
      </label>
      <div className={pl.checks}>
        <label><input type="checkbox" checked={f.is_optional} onChange={(e) => set('is_optional', e.target.checked)} /> Optional add-on</label>
        <label><input type="checkbox" checked={f.is_active} onChange={(e) => set('is_active', e.target.checked)} /> Active (shows in the builder)</label>
        <label><input type="checkbox" checked={f.noDiscount} onChange={(e) => set('noDiscount', e.target.checked)} /> No discount (never taken off by a % discount: rush fees, pass-through costs)</label>
        <label><input type="checkbox" checked={f.partnerOnly} onChange={(e) => setF((x) => ({ ...x, partnerOnly: e.target.checked, partner: e.target.checked ? '' : x.partner }))} /> Partner only (shows when subcontractor pricing is on)</label>
      </div>
      <label className={pl.full}>
        <span className={p.label}>Internal notes (only you see these)</span>
        <textarea className={p.textarea} rows={2} value={f.notes} onChange={(e) => set('notes', e.target.value)} />
      </label>

      {item && onRule && (
        <div className={pl.full}>
          <span className={p.label}>Rules</span>
          {rules.length === 0 && <p className={pl.hint}>None. “Requires” adds the other item automatically; “Suggests” offers it as a one-click add-on.</p>}
          <ul className={pl.rules}>
            {[...rules].sort((a, b) => a.rule_type.localeCompare(b.rule_type)).map((r) => (
              <li key={r.id}>
                <span className={`${pl.badge} ${r.rule_type === 'requires' ? pl.badgeRequires : ''}`}>{r.rule_type === 'requires' ? 'Requires' : 'Suggests'}</span>
                {nameOf(r.related_item_id)}
                <button type="button" className={pl.ruleRemove} aria-label={`Remove rule: ${r.rule_type} ${nameOf(r.related_item_id)}`} disabled={busy}
                  onClick={() => onRule({ action: 'delete_rule', id: r.id })}>×</button>
              </li>
            ))}
          </ul>
          <div className={pl.ruleAdd}>
            <select className={p.select} value={ruleType} onChange={(e) => setRuleType(e.target.value as RuleType)} aria-label="Rule type">
              <option value="suggests">Suggests</option>
              <option value="requires">Requires</option>
            </select>
            <select className={p.select} value={ruleItem} onChange={(e) => setRuleItem(e.target.value)} aria-label="Other item">
              <option value="">Pick an item…</option>
              {byCategory.map(({ c, items }) => items.length > 0 && (
                <optgroup key={c.id} label={c.name}>
                  {items.map((i) => <option key={i.id} value={i.id}>{i.name}</option>)}
                </optgroup>
              ))}
            </select>
            <button type="button" className={`${p.btn} ${p.btnSmall}`} disabled={!ruleItem || busy}
              onClick={async () => { await onRule({ action: 'add_rule', item_id: item.id, rule_type: ruleType, related_item_id: ruleItem }); setRuleItem(''); }}>
              Add rule
            </button>
          </div>
        </div>
      )}

      <div className={pl.formActions}>
        <button type="button" className={`${p.btn} ${p.btnPrimary}`} disabled={!valid || busy} onClick={() => onSave(f)}>{item ? 'Save' : 'Add item'}</button>
        <button type="button" className={p.btn} onClick={onCancel}>Cancel</button>
        {onDelete && <button type="button" className={`${p.btn} ${p.btnDanger} ${pl.push}`} disabled={busy} onClick={onDelete}>Delete</button>}
      </div>
    </div>
  );
}

/** The partner social media rates ("Partner – Social media management" in the builder). */
function PartnerRatesCard({ rates, busy, onSave }: { rates: PartnerRates; busy: boolean; onSave: (r: PartnerRates) => void }) {
  const [open, setOpen] = useState(false);
  const [f, setF] = useState<Record<keyof PartnerRates, string>>(() => Object.fromEntries(Object.entries(rates).map(([k, v]) => [k, String(v)])) as Record<keyof PartnerRates, string>);
  const parsed = Object.fromEntries(Object.entries(f).map(([k, v]) => [k, Number(v.replace(/[$,]/g, ''))])) as PartnerRates;
  const valid = Object.values(parsed).every((n) => Number.isFinite(n) && n >= 0);
  return (
    <section className={`${w.card} ${pl.category}`}>
      <div className={pl.catHead}>
        <div>
          <h2 className={pl.catTitle}>Partner social media rates</h2>
          <p className={pl.catNote}>What “Partner – Social media management” in the estimate builder charges. Promo graphics are priced in their own graphics lines, so here they only pay for writing and scheduling.</p>
        </div>
        <div className={pl.actions}>
          <button type="button" className={`${p.btn} ${p.btnSmall}`} onClick={() => setOpen((o) => !o)}>{open ? 'Close' : 'Edit'}</button>
        </div>
      </div>
      {open ? (
        <div className={pl.form}>
          {(Object.keys(RATE_LABELS) as (keyof PartnerRates)[]).map((k) => (
            <label key={k}>
              <span className={p.label}>{RATE_LABELS[k]} ($)</span>
              <input className={p.input} inputMode="decimal" value={f[k]} onChange={(e) => setF((x) => ({ ...x, [k]: e.target.value }))} />
            </label>
          ))}
          <div className={pl.formActions}>
            <button type="button" className={`${p.btn} ${p.btnPrimary}`} disabled={!valid || busy} onClick={() => { onSave(parsed); setOpen(false); }}>Save rates</button>
            <button type="button" className={p.btn} onClick={() => setOpen(false)}>Cancel</button>
          </div>
        </div>
      ) : (
        <ul className={pl.items}>
          {(Object.keys(RATE_LABELS) as (keyof PartnerRates)[]).map((k) => (
            <li key={k} className={pl.item}><div className={pl.itemRow}><span className={pl.itemMain}>{RATE_LABELS[k]}</span><span className={pl.price}>${rates[k]}</span></div></li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** The nonprofit discount's default % (080); each estimate can change it. */
function NonprofitCard({ percent, busy, onSave }: { percent: number; busy: boolean; onSave: (p: number) => void }) {
  const [v, setV] = useState(String(percent));
  const n = Number(v.replace(/[%\s]/g, ''));
  const valid = n > 0 && n <= 100 && n !== percent;
  return (
    <section className={`${w.card} ${pl.category}`}>
      <div className={pl.catHead}>
        <div>
          <h2 className={pl.catTitle}>Nonprofit discount</h2>
          <p className={pl.catNote}>Turns on by itself for contacts marked Nonprofit; each estimate can change the %. It comes off Thrive’s service fees only, never rush fees, ad spend, printing, subscriptions, domains or other third-party costs.</p>
        </div>
        <div className={pl.actions} style={{ alignItems: 'center' }}>
          <input className={p.input} style={{ width: 80 }} inputMode="decimal" value={v} aria-label="Default nonprofit discount %" onChange={(e) => setV(e.target.value)} />
          <span>%</span>
          <button type="button" className={`${p.btn} ${p.btnSmall}`} disabled={!valid || busy} onClick={() => onSave(n)}>Save</button>
        </div>
      </div>
    </section>
  );
}
