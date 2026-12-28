export const runtime = 'nodejs';
export const maxDuration = 60;

// Signing an intern agreement online (097): the link's key, a typed name and a
// tick. Limited per address so keys can't be guessed; errors never say what exists.

import { NextResponse } from 'next/server';
import { z } from 'zod';
import { signOnline } from '@/lib/internAgreements';
import { InternError } from '@/lib/internRepo';
import { proposalServiceClient } from '@/lib/proposalAccess';
import { parseIpAddress } from '@/lib/proposalSignature';
import { allow } from '@/lib/rateLimit';

const schema = z.object({
  token: z.string().min(10).max(128),
  name: z.string().trim().min(2, 'Type your full name to sign').max(160),
  agreed: z.literal(true, { message: 'Tick the box to agree' }),
});

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message ?? 'Check the form and try again.' }, { status: 400 });
  try {
    const db = proposalServiceClient();
    if (!(await allow(db, req, 'intern_sign', 20, 60 * 60 * 1000))) return NextResponse.json({ error: 'Too many tries. Please wait an hour and try again.' }, { status: 429 });
    await signOnline(db, id, parsed.data.token, {
      name: parsed.data.name, ip: parseIpAddress(req.headers.get('x-forwarded-for')), ua: req.headers.get('user-agent'),
    });
    return NextResponse.json({ ok: true });
  } catch (e) {
    if (e instanceof InternError) return NextResponse.json({ error: e.message }, { status: e.status });
    console.error('[intern sign]', e instanceof Error ? e.name : 'error');
    return NextResponse.json({ error: 'We couldn’t record that. Please try again.' }, { status: 500 });
  }
}
