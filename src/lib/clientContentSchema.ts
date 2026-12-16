// What admin may send for a finished post (094), shared by the content routes.

import { z } from 'zod';

export const postSchema = z.object({
  title: z.string().trim().min(1).max(160),
  caption: z.string().max(5000).nullable().optional(),
  platforms: z.array(z.string().max(40)).max(10).optional(),
  post_on: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
  project_id: z.string().uuid().nullable().optional(),
  item_ids: z.array(z.string().min(1).max(200)).max(20),
  source_ids: z.array(z.string().uuid()).max(100).optional(),
});
