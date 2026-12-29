export const runtime = 'nodejs';
// Post now carries on after the reply, and a video can take minutes.
export const maxDuration = 300;

// One social post (102). PATCH saves it. POST { action }: schedule { at },
// unschedule, publish (now, or the platforms that failed again), duplicate.

import { after } from 'next/server';
import { z } from 'zod';
import { deletePost, duplicatePost, postNow, postSchema, savePost, schedulePost, socialRoute, unschedulePost } from '@/lib/socialRepo';

type Ctx = { params: Promise<{ id: string }> };

export const PATCH = (req: Request, { params }: Ctx) =>
  socialRoute(req, async (db) => savePost(db, (await params).id, postSchema.parse(await req.json().catch(() => null))));

const schema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('schedule'), at: z.string({ message: 'Choose a date and time' }).max(40) }),
  z.object({ action: z.literal('unschedule') }),
  z.object({ action: z.literal('publish') }),
  z.object({ action: z.literal('duplicate') }),
]);

export const POST = (req: Request, { params }: Ctx) => socialRoute(req, async (db) => {
  const { id } = await params;
  const b = schema.parse(await req.json().catch(() => null));
  if (b.action === 'schedule') return schedulePost(db, id, b.at);
  if (b.action === 'unschedule') return unschedulePost(db, id);
  if (b.action === 'duplicate') return duplicatePost(db, id);
  after(await postNow(db, id));
});

export const DELETE = (req: Request, { params }: Ctx) => socialRoute(req, async (db) => deletePost(db, (await params).id));
