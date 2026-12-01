export const runtime = 'nodejs';

// The client signs the agreement (migration 078) on their estimate page: a
// typed name and a tick, recorded with when, from where and a fingerprint of
// the exact text. Invoices waiting on it unlock; Lauren is told.

import { NextResponse } from 'next/server';
import { z } from 'zod';
import { loadClientEstimate } from '@/lib/estimateAccess';
import { proposalServiceClient } from '@/lib/proposalAccess';
import { parseIpAddress } from '@/lib/proposalSignature';
import { ContractError, signContract } from '@/lib/contractRepo';

const schema = z.object({
  token: z.string().min(10).max(128),
  contractId: z.string().uuid(),
  name: z.string().trim().min(2, 'Type your full name to sign').max(160),
  agreed: z.literal(true, { message: 'Tick the box to agree' }),
});

type Ctx = { params: Promise<{ id: string }> };

export async function POST(req: Request, { params }: Ctx) {
  const { id } = await params;
  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message ?? 'Invalid request' }, { status: 400 });
  const est = await loadClientEstimate(id, parsed.data.token);
  if (!est) return NextResponse.json({ error: 'This link isn’t valid.' }, { status: 404 });
  try {
    const signed = await signContract(proposalServiceClient(), id, parsed.data.contractId, {
      name: parsed.data.name, ip: parseIpAddress(req.headers.get('x-forwarded-for')), ua: req.headers.get('user-agent'),
    });
    return NextResponse.json({ ok: true, signed_at: signed.signed_at });
  } catch (e) {
    if (e instanceof ContractError) return NextResponse.json({ error: e.message }, { status: 409 });
    console.error('[contract sign]', e);
    return NextResponse.json({ error: 'We couldn’t record that. Please try again.' }, { status: 500 });
  }
}
