export const runtime = 'nodejs';

// One contract (078): GET its full text and signature; POST { action }:
//   'fresh'  — send a fresh copy from the current template (replaces a waiting one)
//   'cancel' — cancel a waiting one (any invoice waiting on it unlocks)

import { NextResponse } from 'next/server';
import { z } from 'zod';
import { badRequest, requireAdmin } from '@/lib/adminAuth';
import { ContractError, resendFresh, signUrl, voidContract } from '@/lib/contractRepo';

type Ctx = { params: Promise<{ id: string }> };

export async function GET(req: Request, { params }: Ctx) {
  const auth = await requireAdmin(req);
  if (!auth.ok) return auth.response;
  const { id } = await params;
  const { data, error } = await auth.db.from('contracts').select('*').eq('id', id).maybeSingle();
  if (error || !data) return badRequest('Contract not found', 404);
  return NextResponse.json({ ok: true, data: { contract: data, url: await signUrl(auth.db, data) } });
}

const schema = z.object({ action: z.enum(['fresh', 'cancel']) });

export async function POST(req: Request, { params }: Ctx) {
  const auth = await requireAdmin(req);
  if (!auth.ok) return auth.response;
  const { id } = await params;
  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return badRequest('Invalid action');
  try {
    if (parsed.data.action === 'cancel') { await voidContract(auth.db, id); return NextResponse.json({ ok: true, data: null }); }
    const made = await resendFresh(auth.db, id);
    return NextResponse.json({ ok: true, data: { id: made.id } });
  } catch (e) {
    if (e instanceof ContractError) return badRequest(e.message);
    throw e;
  }
}
