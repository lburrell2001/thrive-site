export const runtime = 'nodejs';

// The service price catalog (migration 047). Admin only: GET reads it all for
// the Price List page and the builder's drawer; POST takes one action at a time.

import { NextResponse } from 'next/server';
import { z } from 'zod';
import { badRequest, requireAdmin } from '@/lib/adminAuth';
import { baseName, categoryInput, itemInput, sameName } from '@/lib/priceCatalog';
import { DEFAULT_PARTNER_RATES, partnerRatesSchema } from '@/lib/partnerSocial';

const missing = (message: string) => /price_(categories|items|item_rules)/.test(message) && /does not exist|schema cache|Could not find/i.test(message);
const NOT_READY = 'Run migration 047 in Supabase to use the price list.';
const ITEM_COLUMNS = 'id, category_id, name, description, price, price_type, hours, is_optional, is_active, sort_order, unit, notes';
/** Before 070 there's no deposit_percent column, before 079 no partner columns: save without them. */
const noTerms = (message: string) => /deposit_percent|partner_price|partner_only|no_discount/.test(message);
const withoutNew = (row: Record<string, unknown>, message: string) => {
  if (/no_discount/.test(message)) delete row.no_discount;
  else if (/partner_price|partner_only/.test(message)) { delete row.partner_price; delete row.partner_only; }
  else delete row.deposit_percent;
};

export async function GET(req: Request) {
  const auth = await requireAdmin(req);
  if (!auth.ok) return auth.response;
  const db = auth.db;
  const [categories, items, rules] = await Promise.all([
    // Website type (080) once it's there.
    db.from('price_categories').select('id, name, description, sort_order, website_type').order('sort_order')
      .then(async (r) => (r.error && /website_type/.test(r.error.message) ? db.from('price_categories').select('id, name, description, sort_order').order('sort_order') : r)),
    // Newest columns first (080 no discount, 079 partner prices, 070 payment terms), falling back before they exist.
    db.from('price_items').select(`${ITEM_COLUMNS}, deposit_percent, partner_price, partner_only, no_discount`).order('sort_order')
      .then(async (r) => (r.error && /no_discount/.test(r.error.message) ? db.from('price_items').select(`${ITEM_COLUMNS}, deposit_percent, partner_price, partner_only`).order('sort_order') : r))
      .then(async (r) => (r.error && /partner_/.test(r.error.message) ? db.from('price_items').select(`${ITEM_COLUMNS}, deposit_percent`).order('sort_order') : r))
      .then(async (r) => (r.error && /deposit_percent/.test(r.error.message) ? db.from('price_items').select(ITEM_COLUMNS).order('sort_order') : r)),
    db.from('price_item_rules').select('id, item_id, rule_type, related_item_id'),
  ]);
  const error = categories.error ?? items.error ?? rules.error;
  // The partner social media rates (admin_config, no migration).
  const { data: rateRow } = await db.from('admin_config').select('value').eq('key', 'partner_rates').maybeSingle();
  const rates = partnerRatesSchema.safeParse((() => { try { return JSON.parse(String(rateRow?.value ?? 'null')); } catch { return null; } })());
  // The nonprofit discount's default % (080; admin_config, no column). 15 until it's set.
  const { data: npRow } = await db.from('admin_config').select('value').eq('key', 'nonprofit_percent').maybeSingle();
  const npValue = Number(npRow?.value);
  const nonprofitPercent = npValue > 0 && npValue <= 100 ? npValue : 15;
  if (error) {
    if (missing(error.message)) return NextResponse.json({ ok: true, data: { ready: false, categories: [], items: [], rules: [] } });
    return badRequest(error.message);
  }
  const num = (v: unknown) => (v === null || v === undefined ? null : Number(v));
  return NextResponse.json({
    ok: true,
    data: {
      ready: true,
      categories: categories.data,
      items: ((items.data ?? []) as unknown as Record<string, unknown>[]).map((i) => ({ ...i, price: num(i.price), hours: num(i.hours), deposit_percent: num(i.deposit_percent), partner_price: num(i.partner_price), partner_only: !!i.partner_only, no_discount: !!i.no_discount })),
      nonprofit_percent: nonprofitPercent,
      rules: rules.data,
      partner_rates: rates.success ? rates.data : DEFAULT_PARTNER_RATES,
      // Partner prices can be saved once 079 is in.
      partner_ready: ((items.data ?? []) as unknown as Record<string, unknown>[]).length === 0 || 'partner_only' in (((items.data ?? [])[0] ?? {}) as object),
    },
  });
}

const uuid = z.string().uuid();
const action = z.discriminatedUnion('action', [
  z.object({ action: z.literal('create_category'), category: categoryInput }),
  z.object({ action: z.literal('update_category'), id: uuid, category: categoryInput }),
  z.object({ action: z.literal('delete_category'), id: uuid }),
  z.object({ action: z.literal('create_item'), item: itemInput }),
  z.object({ action: z.literal('update_item'), id: uuid, item: itemInput }),
  z.object({ action: z.literal('delete_item'), id: uuid }),
  z.object({ action: z.literal('set_active'), id: uuid, is_active: z.boolean() }),
  // The full new order of one list (categories, or the items of one category).
  z.object({ action: z.literal('reorder_categories'), ids: z.array(uuid).max(500) }),
  z.object({ action: z.literal('reorder_items'), ids: z.array(uuid).max(1000) }),
  z.object({ action: z.literal('add_rule'), item_id: uuid, rule_type: z.enum(['requires', 'suggests']), related_item_id: uuid }),
  z.object({ action: z.literal('delete_rule'), id: uuid }),
  z.object({ action: z.literal('set_partner_rates'), rates: partnerRatesSchema }),
  z.object({ action: z.literal('set_nonprofit_percent'), percent: z.number().gt(0).max(100) }),
]);

/** Has this item's name been on a saved estimate or invoice? Then it's kept, just inactive. */
async function usedOnPaper(db: import('@supabase/supabase-js').SupabaseClient, name: string): Promise<boolean> {
  const [est, inv] = await Promise.all([
    db.from('estimates').select('line_items'),
    db.from('portal_invoices').select('line_items').not('line_items', 'is', null),
  ]);
  const rows = [...(est.data ?? []), ...(inv.data ?? [])] as { line_items: { name?: string }[] | null }[];
  return rows.some((r) => (r.line_items ?? []).some((l) => typeof l.name === 'string' && sameName(baseName(l.name), name)));
}

export async function POST(req: Request) {
  const auth = await requireAdmin(req);
  if (!auth.ok) return auth.response;
  const db = auth.db;

  const parsed = action.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return badRequest(parsed.error.issues[0]?.message ?? 'Invalid request');
  const body = parsed.data;
  const fail = (message: string) => badRequest(missing(message) ? NOT_READY : /duplicate key.*price_categories_name/.test(message) ? 'There is already a category with that name' : message);

  switch (body.action) {
    case 'create_category': {
      const { data: last } = await db.from('price_categories').select('sort_order').order('sort_order', { ascending: false }).limit(1).maybeSingle();
      const { data, error } = await db.from('price_categories')
        .insert({ ...body.category, sort_order: (last?.sort_order ?? 0) + 10 }).select('id').single();
      if (error) return fail(error.message);
      return NextResponse.json({ ok: true, data });
    }
    case 'update_category': {
      const { error } = await db.from('price_categories').update(body.category).eq('id', body.id);
      if (error) return fail(error.message);
      return NextResponse.json({ ok: true, data: null });
    }
    case 'delete_category': {
      const { count } = await db.from('price_items').select('id', { count: 'exact', head: true }).eq('category_id', body.id);
      if (count) return badRequest('Move or delete the items in this category first.');
      const { error } = await db.from('price_categories').delete().eq('id', body.id);
      if (error) return fail(error.message);
      return NextResponse.json({ ok: true, data: null });
    }
    case 'create_item': {
      const { data: last } = await db.from('price_items').select('sort_order').eq('category_id', body.item.category_id)
        .order('sort_order', { ascending: false }).limit(1).maybeSingle();
      const insert = (row: Record<string, unknown>) => db.from('price_items').insert(row).select('id').single();
      const row: Record<string, unknown> = { ...normalize(body.item), sort_order: (last?.sort_order ?? 0) + 10 };
      let { data, error } = await insert(row);
      for (let i = 0; i < 2 && error && noTerms(error.message); i++) { withoutNew(row, error.message); ({ data, error } = await insert(row)); }
      if (error) return fail(error.message);
      return NextResponse.json({ ok: true, data });
    }
    case 'update_item': {
      const { data: before } = await db.from('price_items').select('category_id').eq('id', body.id).maybeSingle();
      const row: Record<string, unknown> = { ...normalize(body.item), updated_at: new Date().toISOString() };
      // Moved to another category: to the end of it.
      if (before && before.category_id !== body.item.category_id) {
        const { data: last } = await db.from('price_items').select('sort_order').eq('category_id', body.item.category_id)
          .order('sort_order', { ascending: false }).limit(1).maybeSingle();
        row.sort_order = (last?.sort_order ?? 0) + 10;
      }
      let { error } = await db.from('price_items').update(row).eq('id', body.id);
      for (let i = 0; i < 2 && error && noTerms(error.message); i++) { withoutNew(row, error.message); ({ error } = await db.from('price_items').update(row).eq('id', body.id)); }
      if (error) return fail(error.message);
      return NextResponse.json({ ok: true, data: null });
    }
    case 'delete_item': {
      const { data: item } = await db.from('price_items').select('name').eq('id', body.id).maybeSingle();
      if (!item) return badRequest('Item not found', 404);
      if (await usedOnPaper(db, item.name)) {
        const { error } = await db.from('price_items').update({ is_active: false, updated_at: new Date().toISOString() }).eq('id', body.id);
        if (error) return fail(error.message);
        return NextResponse.json({ ok: true, data: { result: 'deactivated' } });
      }
      const { error } = await db.from('price_items').delete().eq('id', body.id);
      if (error) return fail(error.message);
      return NextResponse.json({ ok: true, data: { result: 'deleted' } });
    }
    case 'set_active': {
      const { error } = await db.from('price_items').update({ is_active: body.is_active, updated_at: new Date().toISOString() }).eq('id', body.id);
      if (error) return fail(error.message);
      return NextResponse.json({ ok: true, data: null });
    }
    case 'reorder_categories':
    case 'reorder_items': {
      const table = body.action === 'reorder_categories' ? 'price_categories' : 'price_items';
      const results = await Promise.all(body.ids.map((id, i) => db.from(table).update({ sort_order: (i + 1) * 10 }).eq('id', id)));
      const error = results.find((r) => r.error)?.error;
      if (error) return fail(error.message);
      return NextResponse.json({ ok: true, data: null });
    }
    case 'add_rule': {
      if (body.item_id === body.related_item_id) return badRequest('An item can’t require or suggest itself');
      const { data, error } = await db.from('price_item_rules')
        .upsert({ item_id: body.item_id, rule_type: body.rule_type, related_item_id: body.related_item_id }, { onConflict: 'item_id,rule_type,related_item_id' })
        .select('id').single();
      if (error) return fail(error.message);
      return NextResponse.json({ ok: true, data });
    }
    case 'set_partner_rates': {
      // admin_config has no unique key to upsert on; values are JSON text.
      const value = JSON.stringify(body.rates);
      const now = new Date().toISOString();
      const { data: existing } = await db.from('admin_config').select('key').eq('key', 'partner_rates').maybeSingle();
      const { error } = existing
        ? await db.from('admin_config').update({ value, updated_at: now }).eq('key', 'partner_rates')
        : await db.from('admin_config').insert({ key: 'partner_rates', value, updated_at: now });
      if (error) return fail(error.message);
      return NextResponse.json({ ok: true, data: body.rates });
    }
    case 'set_nonprofit_percent': {
      const value = String(body.percent);
      const now = new Date().toISOString();
      const { data: existing } = await db.from('admin_config').select('key').eq('key', 'nonprofit_percent').maybeSingle();
      const { error } = existing
        ? await db.from('admin_config').update({ value, updated_at: now }).eq('key', 'nonprofit_percent')
        : await db.from('admin_config').insert({ key: 'nonprofit_percent', value, updated_at: now });
      if (error) return fail(error.message);
      return NextResponse.json({ ok: true, data: { percent: body.percent } });
    }
    case 'delete_rule': {
      const { error } = await db.from('price_item_rules').delete().eq('id', body.id);
      if (error) return fail(error.message);
      return NextResponse.json({ ok: true, data: null });
    }
  }
}

/** Included items cost nothing; only hourly items carry hours. */
function normalize(item: z.infer<typeof itemInput>) {
  return {
    ...item,
    price: item.price_type === 'included' ? 0 : item.price,
    hours: item.price_type === 'hourly' ? (item.hours ?? 1) : null,
  };
}
