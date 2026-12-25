export const runtime = 'nodejs';

// A case-study photo as an email-safe JPEG (?src=<the case-study image src>).
// Most portfolio photos are WebP, which Outlook doesn't show; emails picked
// from the portfolio point here instead. Only photos in the portfolio
// library are served. Not under /api/, which robots.txt keeps crawlers out of.

import sharp from 'sharp';
import { collageLibrary } from '@/lib/homeCollage';
import { caseImageUrl } from '@/lib/storage';
import { SITE_URL } from '@/lib/seo';

export async function GET(req: Request) {
  const src = new URL(req.url).searchParams.get('src') ?? '';
  const known = collageLibrary().some((p) => p.images.some((im) => im.src === src));
  if (!known) return new Response('Not found', { status: 404 });
  try {
    // public/ files aren't inside the function on Vercel: fetched over HTTP.
    const origin = process.env.NODE_ENV === 'production' ? SITE_URL : new URL(req.url).origin;
    const res = await fetch(new URL(caseImageUrl(src, 1600), origin), { cache: 'no-store' });
    if (!res.ok) throw new Error(`image ${res.status}`);
    const jpeg = await sharp(Buffer.from(await res.arrayBuffer()))
      .resize({ width: 1200, height: 1500, fit: 'inside', withoutEnlargement: true })
      .flatten({ background: '#ffffff' })
      .jpeg({ quality: 80, mozjpeg: true })
      .toBuffer();
    return new Response(new Uint8Array(jpeg), {
      headers: { 'Content-Type': 'image/jpeg', 'Cache-Control': 'public, max-age=86400, s-maxage=2592000, stale-while-revalidate=2592000' },
    });
  } catch (e) {
    console.error('[email-image]', e);
    return new Response('Image unavailable', { status: 502 });
  }
}
