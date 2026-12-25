export const runtime = 'nodejs';

// Portfolio projects for the email designer's "Pick from portfolio": every
// case-study photo by project (the same library as the homepage picker), with
// the title, a short caption and the project page link filled in.

import { NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/adminAuth';
import { collageLibrary } from '@/lib/homeCollage';
import { workTitle } from '@/lib/conceptWork';
import { CASE_STUDIES } from '@/app/work/caseStudies';

/** "Website · Nonprofit, Web Design & Development" → "Web Design & Development". */
function serviceOf(category: string | null | undefined) {
  const parts = (category ?? '').split(',').map((s) => s.trim()).filter(Boolean);
  return parts.length > 1 ? parts[parts.length - 1] : '';
}

export async function GET(req: Request) {
  const auth = await requireAdmin(req);
  if (!auth.ok) return auth.response;
  const { data } = await auth.db.from('projects').select('slug, category');
  const category = new Map((data ?? []).map((r: { slug: string; category: string | null }) => [r.slug, r.category]));
  const projects = collageLibrary().map((p) => {
    const type = CASE_STUDIES[p.slug]?.meta.find((m) => m.label === 'Type')?.value ?? '';
    return {
      slug: p.slug,
      title: workTitle(p.slug, p.title),
      caption: serviceOf(category.get(p.slug)) || (/social/i.test(type) ? 'Social Media' : type),
      href: `/work/${p.slug}`,
      images: p.images.map((im) => ({ src: im.src, thumb: im.url, alt: im.alt })),
    };
  });
  return NextResponse.json({ ok: true, data: projects });
}
