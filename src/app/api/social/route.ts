export const runtime = 'nodejs';

// Thrive's own social posts (102): the list with the Meta connection, and a new draft.

import { createPost, listPosts, postSchema, socialRoute } from '@/lib/socialRepo';

export const GET = (req: Request) => socialRoute(req, (db) => listPosts(db));
export const POST = (req: Request) => socialRoute(req, async (db) => createPost(db, postSchema.parse(await req.json().catch(() => null))));
