export const runtime = 'nodejs';

// Contracts (migration 078): GET the sent/signed list and both templates;
// PUT a template (bumps its version — contracts already sent keep their text).

import { NextResponse } from 'next/server';
import { z } from 'zod';
import { badRequest, requireAdmin } from '@/lib/adminAuth';
import { getTemplates, listContracts } from '@/lib/contractRepo';

export async function GET(req: Request) {
  const auth = await requireAdmin(req);
  if (!auth.ok) return auth.response;
  const [contracts, templates] = await Promise.all([listContracts(auth.db), getTemplates(auth.db)]);
  return NextResponse.json({ ok: true, data: { contracts, templates, ready: templates.length > 0 } });
}

const templateSchema = z.object({
  kind: z.enum(['client', 'subcontract', 'intern', 'intern_consent']),
  title: z.string().trim().min(2, 'Give it a title').max(120),
  body: z.string().trim().min(50, 'The contract is too short').max(60000),
});

export async function PUT(req: Request) {
  const auth = await requireAdmin(req);
  if (!auth.ok) return auth.response;
  const parsed = templateSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return badRequest(parsed.error.issues[0]?.message ?? 'Invalid template');
  const { data: cur, error: curErr } = await auth.db.from('contract_templates').select('version').eq('kind', parsed.data.kind).maybeSingle();
  if (curErr) return badRequest('Run migration 078 first');
  if (!cur && parsed.data.kind.startsWith('intern')) return badRequest('Run migration 097 first');
  const { data, error } = await auth.db.from('contract_templates').upsert({
    kind: parsed.data.kind, title: parsed.data.title, body: parsed.data.body,
    version: (cur?.version ?? 0) + 1, updated_at: new Date().toISOString(),
  }).select('*').single();
  if (error) return badRequest(error.message);
  return NextResponse.json({ ok: true, data });
}
