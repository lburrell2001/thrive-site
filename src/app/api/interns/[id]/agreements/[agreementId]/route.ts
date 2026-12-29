export const runtime = 'nodejs';

// One agreement (097). POST { action }:
//   send { to }    email the draft; `to` must be the addresses the server would use
//   send_again     again to whoever hasn't signed, links good for 30 more days
//   countersign    Lauren signs, once everyone else has
//   cancel         stop its signing links
//   upload_url     a one-time link for the signed copy → then attach { path, name }
//   set_project    file it under one of their projects, or none (101)
//   open { which } a five-minute link to the original or the signed copy
// PATCH marks it sent/signed by hand; DELETE removes it and its files.

import { z } from 'zod';
import { cancelAgreement, countersign, sendAgain, sendAgreement, signedCopyPath } from '@/lib/internAgreements';
import {
  InternError, attachUpload, deleteAgreement, fileLink, filedSchema, getAgreement, internRoute, readBody, setAgreementProject, startUpload, updateFiled,
} from '@/lib/internRepo';

export const maxDuration = 60;

type Ctx = { params: Promise<{ id: string; agreementId: string }> };

const schema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('send'), to: z.array(z.string().max(254)).min(1).max(2) }),
  z.object({ action: z.literal('send_again') }),
  z.object({ action: z.literal('countersign'), name: z.string().trim().min(2).max(160) }),
  z.object({ action: z.literal('cancel') }),
  z.object({ action: z.literal('upload_url'), type: z.string().max(100), size: z.number().int().positive() }),
  z.object({ action: z.literal('attach'), path: z.string().max(300), name: z.string().trim().min(1).max(300) }),
  z.object({ action: z.literal('set_project'), project_id: z.string().uuid().nullable() }),
  z.object({ action: z.literal('open'), which: z.enum(['original', 'signed']) }),
]);

export const POST = (req: Request, { params }: Ctx) => internRoute(req, async (db) => {
  const { id, agreementId } = await params;
  const parsed = schema.safeParse(await readBody(req));
  if (!parsed.success) throw new InternError('Something was missing. Reload and try again.');
  const b = parsed.data;
  switch (b.action) {
    case 'send': return sendAgreement(db, id, agreementId, b.to);
    case 'send_again': return sendAgain(db, id, agreementId);
    case 'countersign': return countersign(db, id, agreementId, b.name);
    case 'cancel': return cancelAgreement(db, id, agreementId);
    case 'upload_url': return startUpload(db, id, agreementId, b);
    case 'attach': return attachUpload(db, id, agreementId, b);
    case 'set_project': return setAgreementProject(db, id, agreementId, b.project_id);
    case 'open': {
      const a = await getAgreement(db, id, agreementId);
      if (b.which === 'signed') return fileLink(db, await signedCopyPath(db, a));
      if (!a.pdf_path) throw new InternError('No PDF stored for this one.', 404);
      return fileLink(db, a.pdf_path);
    }
  }
});

export const PATCH = (req: Request, { params }: Ctx) => internRoute(req, async (db) => {
  const { id, agreementId } = await params;
  return updateFiled(db, id, agreementId, filedSchema.parse(await readBody(req)));
});

export const DELETE = (req: Request, { params }: Ctx) => internRoute(req, async (db) => {
  const { id, agreementId } = await params;
  return deleteAgreement(db, id, agreementId);
});
