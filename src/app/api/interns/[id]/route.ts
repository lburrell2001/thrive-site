export const runtime = 'nodejs';

// One intern (097): everything on their page, saving their details, and
// deleting them with their payments, agreements and files (needs their name typed).

import { z } from 'zod';
import { deleteIntern, internDetail, internRoute, internSchema, readBody, updateIntern } from '@/lib/internRepo';

type Ctx = { params: Promise<{ id: string }> };

export const GET = (req: Request, { params }: Ctx) => internRoute(req, async (db) => internDetail(db, (await params).id));

export const PATCH = (req: Request, { params }: Ctx) =>
  internRoute(req, async (db) => updateIntern(db, (await params).id, internSchema.parse(await readBody(req))));

const confirmSchema = z.object({ name: z.string({ message: 'Type their full name to delete them.' }).max(200) }, { message: 'Type their full name to delete them.' });

export const DELETE = (req: Request, { params }: Ctx) =>
  internRoute(req, async (db) => deleteIntern(db, (await params).id, confirmSchema.parse(await readBody(req)).name));
