export const runtime = 'nodejs';
export const maxDuration = 60;

// Photos and videos for social posts (102): a one-time upload link, then
// `attach` reads a photo's size; or a copy of a portfolio photo.

import { z } from 'zod';
import { attachPhoto, fromPortfolio, socialRoute, startUpload } from '@/lib/socialRepo';

const schema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('upload_url'), type: z.string().max(100), size: z.number().int().positive() }),
  z.object({ action: z.literal('attach'), path: z.string().max(200) }),
  z.object({ action: z.literal('portfolio'), src: z.string().max(500) }),
]);

export const POST = (req: Request) => socialRoute(req, async (db) => {
  const b = schema.parse(await req.json().catch(() => null));
  if (b.action === 'upload_url') return startUpload(db, b);
  return b.action === 'attach' ? attachPhoto(db, b.path) : fromPortfolio(db, b.src, new URL(req.url).origin);
});
