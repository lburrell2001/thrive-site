// Browser side: send one file into a OneDrive upload session (094), in pieces,
// so big phone videos never pass through the site. If the browser can't reach
// OneDrive (blocked cross-site request), the rest goes through `proxy`, a
// site route that passes each smaller piece on.

import { DIRECT_CHUNK, PROXY_CHUNK } from './clientContent';

export type ProxyChunk = (chunk: Blob, range: string) => Promise<{ done: boolean; item: { id: string } | null }>;

// Once OneDrive refuses this browser directly, don't try again this visit.
let proxyOnly = false;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

class Retryable extends Error {}

export async function uploadToOneDrive(
  file: File,
  uploadUrl: string,
  opts: { proxy: ProxyChunk; onProgress?: (sent: number) => void; signal?: AbortSignal },
): Promise<{ id: string }> {
  const size = file.size;
  let direct = !proxyOnly;
  let offset = 0;

  while (offset < size) {
    const end = Math.min(offset + (direct ? DIRECT_CHUNK : PROXY_CHUNK), size);
    const range = `bytes ${offset}-${end - 1}/${size}`;
    const blob = file.slice(offset, end);
    let switched = false;

    for (let attempt = 0; ; attempt++) {
      try {
        if (direct) {
          const res = await fetch(uploadUrl, { method: 'PUT', headers: { 'Content-Range': range }, body: blob, signal: opts.signal });
          if (res.status === 200 || res.status === 201) {
            const item = (await res.json()) as { id?: string };
            if (!item.id) throw new Error('OneDrive didn’t say where the file went.');
            opts.onProgress?.(size);
            return { id: item.id };
          }
          if (res.status === 202) break;
          if (res.status >= 500 || res.status === 429) throw new Retryable(`OneDrive is busy (${res.status})`);
          const body = (await res.json().catch(() => ({}))) as { error?: { message?: string } };
          throw new Error(body.error?.message ?? `The upload was refused (${res.status})`);
        } else {
          const r = await opts.proxy(blob, range);
          if (r.done) {
            if (!r.item?.id) throw new Error('OneDrive didn’t say where the file went.');
            opts.onProgress?.(size);
            return { id: r.item.id };
          }
          break;
        }
      } catch (e) {
        if (opts.signal?.aborted) throw e;
        // A blocked cross-site request shows up as a TypeError before anything is sent.
        if (direct && offset === 0 && e instanceof TypeError) {
          direct = false;
          proxyOnly = true;
          switched = true;
          break;
        }
        if (attempt >= 3 || !(e instanceof Retryable || e instanceof TypeError || (e instanceof Error && /busy|network|fetch|timed? ?out/i.test(e.message)))) throw e;
        await sleep(1500 * 2 ** attempt);
      }
    }
    if (switched) continue;
    offset = end;
    opts.onProgress?.(offset);
  }
  throw new Error('The upload ended early.');
}

/** Run `work` over the items, `limit` at a time (several files upload at once). */
export async function eachLimit<T>(items: T[], limit: number, work: (item: T, index: number) => Promise<void>) {
  let next = 0;
  const run = async () => {
    while (next < items.length) {
      const i = next++;
      await work(items[i], i);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, run));
}
