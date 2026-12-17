// Browser: get OneDrive files into the phone's camera roll (or downloaded on a
// computer) so CapCut / Edits can open them.
//
// A phone only shows the share sheet ("Save Video") right after a tap, and
// downloading a big clip takes longer than that — so it's two taps:
// prepareFiles() downloads them (with progress), then shareFiles() runs from
// the second tap. OneDrive's download links last about an hour. If the browser
// can't fetch them straight from OneDrive, the pieces come through
// /api/admin/content/download instead.

import { adminHeaders } from './adminSession';

export type SaveFile = { name: string; src: string | null | undefined; mime?: string | null; size?: number };

export const isPhone = () => typeof navigator !== 'undefined' && /iPhone|iPad|iPod|Android/i.test(navigator.userAgent);
export const canShareFiles = () => typeof navigator !== 'undefined' && typeof navigator.canShare === 'function' && isPhone();

const PIECE = 4 * 1024 * 1024;
let proxyOnly = false;

async function direct(src: string, onBytes: (n: number) => void): Promise<Blob> {
  const res = await fetch(src);
  if (!res.ok) throw new Error(`Download failed (${res.status})`);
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

async function proxied(src: string, size: number | undefined, onBytes: (n: number) => void): Promise<Blob> {
  const headers = await adminHeaders();
  const parts: ArrayBuffer[] = [];
  let start = 0;
  let total = size ?? Infinity;
  while (start < total) {
    const end = Math.min(start + PIECE, total) - 1;
    const res = await fetch('/api/admin/content/download', {
      headers: { ...headers, 'X-Download-Url': src, Range: `bytes=${start}-${Number.isFinite(end) ? end : start + PIECE - 1}` },
    });
    if (!res.ok) {
      const j = (await res.json().catch(() => ({}))) as { error?: string };
      throw new Error(j.error ?? `Download failed (${res.status})`);
    }
    const buf = await res.arrayBuffer();
    const range = /\/(\d+)$/.exec(res.headers.get('content-range') ?? '');
    if (range) total = Number(range[1]);
    parts.push(buf);
    start += buf.byteLength;
    onBytes(start);
    if (!buf.byteLength || res.status === 200) break; // the whole file came back at once
  }
  return new Blob(parts);
}

/** Download the files into memory. onProgress gets 0–1. */
export async function prepareFiles(files: SaveFile[], onProgress?: (share: number) => void): Promise<File[]> {
  const list = files.filter((f): f is SaveFile & { src: string } => Boolean(f.src));
  if (!list.length) throw new Error('No download link yet. Refresh the page and try again.');
  const totalBytes = list.reduce((n, f) => n + (f.size ?? 0), 0);
  let before = 0;
  const out: File[] = [];
  for (const [i, f] of list.entries()) {
    const tick = (n: number) => onProgress?.(totalBytes ? Math.min(1, (before + n) / totalBytes) : (i + Math.min(1, n / (f.size || n || 1))) / list.length);
    let blob: Blob | null = null;
    if (!proxyOnly) {
      try { blob = await direct(f.src, tick); }
      catch (e) {
        if (!(e instanceof TypeError)) throw e;
        proxyOnly = true; // OneDrive refused the browser: go through the site from now on
      }
    }
    blob ??= await proxied(f.src, f.size, tick);
    before += f.size ?? blob.size;
    out.push(new File([blob], f.name, { type: f.mime || 'video/quicktime' }));
  }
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
