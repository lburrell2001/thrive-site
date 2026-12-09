import type { Metadata } from 'next';
import { WORK_PHOTOS } from '@/lib/workPhotos';
import { absoluteUrl, buildPageMetadata } from '@/lib/seo';
import Shell from '../_site/Shell';
import TrueColorView from '../_site/true-color/TrueColorView';

// Placeholder link-preview picture (1200×630): replace the file, keep the name.
const OG = { url: absoluteUrl('/true-color-og.png'), width: 1200, height: 630, alt: 'True Color by Thrive Creative Studios: Your brand should look like you.' };

const base = buildPageMetadata({
  title: 'True Color: Brand, Website and Social in 6 Weeks',
  description: 'A brand refresh, a starter website and 3 months of social media for founders with a real story. Live in 6 weeks, $3,550. Get a free Brand Color Check.',
  path: '/true-color',
});

export const metadata: Metadata = {
  ...base,
  openGraph: { ...base.openGraph, images: [OG] },
  twitter: { ...base.twitter, images: [OG] },
};

export default function TrueColorPage() {
  // Real work, one photo per project: a brand, a website, social.
  const photos = [WORK_PHOTOS['brand-design'][0], WORK_PHOTOS['digital-design'][1], WORK_PHOTOS['social-media'][0], WORK_PHOTOS['brand-design'][3]];
  return (
    <Shell>
      <TrueColorView photos={photos} />
    </Shell>
  );
}
