export const runtime = 'nodejs';

// One of an intern's projects (101): edit, or delete (its agreements and payments stay).

import { deleteProject, internRoute, projectSchema, readBody, saveProject } from '@/lib/internRepo';

type Ctx = { params: Promise<{ id: string; projectId: string }> };

export const PATCH = (req: Request, { params }: Ctx) => internRoute(req, async (db) => {
  const { id, projectId } = await params;
  return saveProject(db, id, projectId, projectSchema.parse(await readBody(req)));
});

export const DELETE = (req: Request, { params }: Ctx) => internRoute(req, async (db) => {
  const { id, projectId } = await params;
  return deleteProject(db, id, projectId);
});
