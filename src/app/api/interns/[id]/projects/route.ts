export const runtime = 'nodejs';

// Adding a project to an intern (101).

import { internRoute, projectSchema, readBody, saveProject } from '@/lib/internRepo';

type Ctx = { params: Promise<{ id: string }> };

export const POST = (req: Request, { params }: Ctx) =>
  internRoute(req, async (db) => saveProject(db, (await params).id, null, projectSchema.parse(await readBody(req))));
