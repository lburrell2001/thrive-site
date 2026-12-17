// Browser: get OneDrive files into the phone's camera roll (or downloaded on a
// computer) so CapCut / Edits can open them.
//
// A phone only shows the share sheet ("Save Video") right after a tap, and
// downloading a big clip takes longer than that — so it's two taps:
// prepareFiles() downloads them (with progress), then shareFiles() runs from
// the second tap. OneDrive's download links last about an hour. If the browser
// can't fetch them straight from OneDrive, the pieces come through
// /api/admin/content/download instead. Either way a file comes down in several
// pieces at once, two files at a time.

import { adminHeaders } from './adminSession';

export type SaveFile = { name: string; src: string | null | undefined; mime?: string | null; size?: number };

export const isPhone = () => typeof navigator !== 'undefined' && /iPhone|iPad|iPod|Android/i.test(navigator.userAgent);
export const canShareFiles = () => typeof navigator !== 'undefined' && typeof navigator.canShare === 'function' && isPhone();

const PIECE = 4 * 1024 * 1024; // through the site (Vercel's 4.5 MB limit)
const DIRECT_PIECE = 8 * 1024 * 1024; // straight from OneDrive
const AT_ONCE = 4; // pieces of one file downloading together
const FILES_AT_ONCE = 2;
let proxyOnly = false;

async function eachLimit<T>(items: T[], limit: number, work: (item: T, i: number) => Promise<void>) {
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) { const i = next++; await work(items[i], i); }
  }));
}

/** One whole stream (size unknown, or OneDrive ignored the range). */
async function stream(res: Response, onBytes: (n: number) => void): Promise<Blob> {
  if (!res.body) return res.blob();
  const reader = res.body.getReader();
  const parts: Uint8Array[] = [];
  let got = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    parts.push(value);
    got += value.byteLength;
    onBytes(got);
  }
  return new Blob(parts as BlobPart[]);
}

/** Straight from OneDrive's download link: several byte ranges at once. */
async function direct(src: string, size: number | undefined, onBytes: (n: number) => void): Promise<Blob> {
  if (!size || size <= DIRECT_PIECE * 1.5) {
    const res = await fetch(src);
    if (!res.ok) throw new Error(res.status === 401 || res.status === 403 ? 'The link expired. Refresh the page and try again.' : `Download failed (${res.status})`);
    return stream(res, onBytes);
  }
  const ranges: [number, number][] = [];
  for (let at = 0; at < size; at += DIRECT_PIECE) ranges.push([at, Math.min(at + DIRECT_PIECE, size) - 1]);
  const parts: Blob[] = new Array(ranges.length);
  const got = new Array<number>(ranges.length).fill(0);
  const tick = () => onBytes(got.reduce((a, b) => a + b, 0));
  let whole: Blob | null = null;
  await eachLimit(ranges, AT_ONCE, async ([a, b], i) => {
    if (whole) return;
    const res = await fetch(src, { headers: { Range: `bytes=${a}-${b}` } });
    if (res.status === 200) {
      // OneDrive sent the whole file instead of a piece: use it.
      whole = await stream(res, (n) => { got.fill(0); got[0] = n; tick(); });
      return;
    }
    if (res.status !== 206) throw new Error(res.status === 401 || res.status === 403 ? 'The link expired. Refresh the page and try again.' : `Download failed (${res.status})`);
    parts[i] = await res.blob();
    got[i] = parts[i].size;
    tick();
  });
  return whole ?? new Blob(parts);
}

/** Through the site, 4 MiB pieces, several at once. */
async function proxied(src: string, size: number | undefined, onBytes: (n: number) => void): Promise<Blob> {
  const headers = await adminHeaders();
  const piece = async (a: number, b: number) => {
    const res = await fetch('/api/admin/content/download', { headers: { ...headers, 'X-Download-Url': src, Range: `bytes=${a}-${b}` } });
    if (!res.ok) {
      const j = (await res.json().catch(() => ({}))) as { error?: string };
      throw new Error(j.error ?? `Download failed (${res.status})`);
    }
    const total = Number(/\/(\d+)$/.exec(res.headers.get('content-range') ?? '')?.[1]) || undefined;
    return { buf: await res.arrayBuffer(), total };
  };
  // The first piece also says how big the file is.
  const first = await piece(0, PIECE - 1);
  const total = size ?? first.total ?? first.buf.byteLength;
  const ranges: [number, number][] = [];
  for (let at = first.buf.byteLength; at < total; at += PIECE) ranges.push([at, Math.min(at + PIECE, total) - 1]);
  const parts: ArrayBuffer[] = new Array(ranges.length);
  let done = first.buf.byteLength;
  onBytes(done);
  await eachLimit(ranges, AT_ONCE, async ([a, b], i) => {
    parts[i] = (await piece(a, b)).buf;
    done += parts[i].byteLength;
    onBytes(done);
  });
  return new Blob([first.buf, ...parts]);
}

/** Download the files into memory (two at a time). onProgress gets 0–1. */
export async function prepareFiles(files: SaveFile[], onProgress?: (share: number) => void): Promise<File[]> {
  const list = files.filter((f): f is SaveFile & { src: string } => Boolean(f.src));
  if (!list.length) throw new Error('No download link yet. Refresh the page and try again.');
  const sizes = list.map((f) => f.size ?? 0);
  const totalBytes = sizes.reduce((n, x) => n + x, 0);
  const got = new Array<number>(list.length).fill(0);
  const report = () => onProgress?.(totalBytes ? Math.min(1, got.reduce((a, b) => a + b, 0) / totalBytes) : 0);
  const out: File[] = new Array(list.length);
  await eachLimit(list, FILES_AT_ONCE, async (f, i) => {
    const tick = (n: number) => { got[i] = n; report(); };
    let blob: Blob | null = null;
    if (!proxyOnly) {
      try { blob = await direct(f.src, f.size, tick); }
      catch (e) {
        if (!(e instanceof TypeError)) throw e;
        proxyOnly = true; // OneDrive refused the browser: go through the site from now on
      }
    }
    blob ??= await proxied(f.src, f.size, tick);
    got[i] = f.size ?? blob.size;
    report();
    out[i] = new File([blob], f.name, { type: f.mime || 'video/quicktime' });
  });
  onProgress?.(1);
  return out;
}

/** Call straight from a tap: the share sheet, where "Save Video" puts them in the camera roll. */
export async function shareFiles(files: File[]): Promise<'shared' | 'cancelled'> {
  if (!navigator.canShare?.({ files })) throw new Error('This phone can’t save these from here. Open the folder in the OneDrive app and tap Save.');
  try {
    await navigator.share({ files });
    return 'shared';
  } catch (e) {
    if (e instanceof DOMException && e.name === 'AbortError') return 'cancelled';
    throw new Error('The save sheet didn’t open. Tap the button again.');
  }
}

/** On a computer: a normal download of each file. */
export async function downloadFiles(files: SaveFile[]) {
  for (const f of files) {
    if (!f.src) continue;
    const a = document.createElement('a');
    a.href = f.src;
    a.download = f.name;
    a.rel = 'noopener';
    document.body.appendChild(a);
    a.click();
    a.remove();
    await new Promise((r) => setTimeout(r, 400));
  }
}
