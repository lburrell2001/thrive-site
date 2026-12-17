export const runtime = 'nodejs';
export const maxDuration = 60;

// One piece of a OneDrive file for "Save to this phone", passed through the
// site only when the browser can't fetch OneDrive's download link itself.
// X-Download-Url must be a OneDrive / SharePoint link; Range is at most 4 MiB
// (Vercel's response limit is 4.5 MB).

import { requireAdmin } from '@/lib/adminAuth';
import { isUploadUrl } from '@/lib/clientContentRepo';

const MAX = 4 * 1024 * 1024;

export async function GET(req: Request) {
  const auth = await requireAdmin(req);
  if (!auth.ok) return auth.response;
  const url = req.headers.get('x-download-url') ?? '';
  const m = /^bytes=(\d+)-(\d+)$/.exec(req.headers.get('range') ?? '');
  if (!isUploadUrl(url) || !m || Number(m[2]) < Number(m[1]) || Number(m[2]) - Number(m[1]) + 1 > MAX) {
    return Response.json({ error: 'Bad request' }, { status: 400 });
  }
  const res = await fetch(url, { headers: { Range: `bytes=${m[1]}-${m[2]}` }, cache: 'no-store', redirect: 'follow' });
  if (!res.ok) return Response.json({ error: `OneDrive: ${res.status === 401 || res.status === 403 ? 'the link expired. Refresh the page.' : `download failed (${res.status})`}` }, { status: 502 });
  const body = await res.arrayBuffer();
  if (res.status === 200 && body.byteLength > MAX) return Response.json({ error: 'OneDrive sent the whole file at once. Open it in the OneDrive app instead.' }, { status: 502 });
  return new Response(body, {
    status: res.status,
    headers: {
      'Content-Type': 'application/octet-stream',
      'Content-Range': res.headers.get('content-range') ?? `bytes ${m[1]}-${Number(m[1]) + body.byteLength - 1}/${body.byteLength}`,
      'Cache-Control': 'no-store',
    },
  });
}
