export const runtime = 'nodejs';

// One intern payment (097): edit or delete.

import { deletePayment, internRoute, paymentSchema, readBody, savePayment } from '@/lib/internRepo';

type Ctx = { params: Promise<{ id: string; paymentId: string }> };

export const PATCH = (req: Request, { params }: Ctx) => internRoute(req, async (db) => {
  const { id, paymentId } = await params;
  return savePayment(db, id, paymentId, paymentSchema.parse(await readBody(req)));
});

export const DELETE = (req: Request, { params }: Ctx) => internRoute(req, async (db) => {
  const { id, paymentId } = await params;
  return deletePayment(db, id, paymentId);
});
