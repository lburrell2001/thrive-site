export const runtime = 'nodejs';

// An intern's agreements (097): file one handled elsewhere, preview the PDF of
// one being written, or save it as a draft.

import { z } from 'zod';
import { draftSchema, previewPdf, saveDraft } from '@/lib/internAgreements';
import { fileAgreement, filedSchema, internRoute, readBody } from '@/lib/internRepo';

export const maxDuration = 60;

type Ctx = { params: Promise<{ id: string }> };

const schema = z.object({
  action: z.enum(['file', 'preview', 'save_draft']),
  draft_id: z.string().uuid().nullish(),
  data: z.unknown(),
}, { message: 'Check the form and try again.' });

export const POST = (req: Request, { params }: Ctx) => internRoute(req, async (db) => {
  const { id } = await params;
  const b = schema.parse(await readBody(req));
  if (b.action === 'file') return fileAgreement(db, id, filedSchema.parse(b.data));
  const draft = draftSchema.parse(b.data);
  return b.action === 'preview' ? previewPdf(db, id, draft) : saveDraft(db, id, b.draft_id ?? null, draft);
});
