import { buildPageMetadata } from '@/lib/seo';
import { WORK_PHOTOS } from '@/lib/workPhotos';
import Shell from '../_site/Shell';
import ColorCheckView from '../_site/color-check/ColorCheckView';

export const metadata = buildPageMetadata({
  title: 'Free Brand Color Check',
  description: 'Does your brand look like you? Answer six quick questions and see where your color is showing and where it’s fading. Free, and your results are instant.',
  path: '/color-check',
});

export default function ColorCheckPage() {
  // Real work, one photo per project.
  return (
    <Shell>
      <ColorCheckView photos={[WORK_PHOTOS['brand-design'][0], WORK_PHOTOS['brand-design'][3], WORK_PHOTOS['social-media'][1]]} />
    </Shell>
  );
}
