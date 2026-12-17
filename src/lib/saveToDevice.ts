// Browser: get OneDrive files onto this device so CapCut / Edits can open them.
// On a phone, the share sheet ("Save Video" puts them in the camera roll);
// on a computer, a normal download. OneDrive's download links last about an
// hour, so an old page may need a refresh first.

export type SaveFile = { name: string; src: string | null | undefined; mime?: string | null };
export type SaveResult = 'shared' | 'downloaded' | 'opened' | 'cancelled';

const phone = () => typeof navigator !== 'undefined' && /iPhone|iPad|iPod|Android/i.test(navigator.userAgent);

export async function saveToDevice(files: SaveFile[], onProgress?: (done: number, total: number) => void): Promise<SaveResult> {
  const list = files.filter((f): f is SaveFile & { src: string } => Boolean(f.src));
  if (!list.length) throw new Error('No download link yet. Refresh the page and try again.');

  if (phone() && typeof navigator.canShare === 'function') {
    try {
      const out: File[] = [];
      for (const [i, f] of list.entries()) {
        onProgress?.(i, list.length);
        const res = await fetch(f.src);
        if (!res.ok) throw new Error(`Download failed (${res.status})`);
        const blob = await res.blob();
        out.push(new File([blob], f.name, { type: f.mime || blob.type || 'application/octet-stream' }));
      }
      onProgress?.(list.length, list.length);
      if (navigator.canShare({ files: out })) {
        await navigator.share({ files: out });
        return 'shared';
      }
    } catch (e) {
      if (e instanceof DOMException && e.name === 'AbortError') return 'cancelled';
      // OneDrive refused the browser, or the phone ran out of room: open it instead
      // (Safari plays it; Share → Save Video).
    }
    window.open(list[0].src, '_blank', 'noopener');
    return 'opened';
  }

  // Computer: OneDrive's links download as attachments.
  for (const f of list) {
    const a = document.createElement('a');
    a.href = f.src;
    a.download = f.name;
    a.rel = 'noopener';
    document.body.appendChild(a);
    a.click();
    a.remove();
    await new Promise((r) => setTimeout(r, 400));
  }
  return 'downloaded';
}
