export const runtime = 'nodejs';

// Interns (migration 097), behind the admin sign-in: the list with totals, and adding one.

import { createIntern, internRoute, internSchema, listInterns, readBody } from '@/lib/internRepo';

export const GET = (req: Request) => internRoute(req, (db) => listInterns(db));

export const POST = (req: Request) => internRoute(req, async (db) => createIntern(db, internSchema.parse(await readBody(req))));
