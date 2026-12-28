export const runtime = 'nodejs';

// Adding a payment to an intern (097). A record only: no money moves.

import { internRoute, paymentSchema, readBody, savePayment } from '@/lib/internRepo';

type Ctx = { params: Promise<{ id: string }> };

export const POST = (req: Request, { params }: Ctx) =>
  internRoute(req, async (db) => savePayment(db, (await params).id, null, paymentSchema.parse(await readBody(req))));
