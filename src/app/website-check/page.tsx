import { buildPageMetadata } from '@/lib/seo';
import { WORK_PHOTOS } from '@/lib/workPhotos';
import Shell from '../_site/Shell';
import WebsiteCheckView from '../_site/website-check/WebsiteCheckView';

export const metadata = buildPageMetadata({
  title: 'Free Website Check',
  description: 'Is your website working as hard as you do? Get a free Website Check: what’s working, what’s costing you customers, and one quick win.',
  path: '/website-check',
});

export default function WebsiteCheckPage() {
  // Real work, one photo per project.
  return (
    <Shell>
      <WebsiteCheckView photos={WORK_PHOTOS['digital-design'].slice(0, 3)} />
    </Shell>
  );
}
