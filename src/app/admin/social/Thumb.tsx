import { storageThumb, storageUrl } from '@/lib/storage';
import type { SocialMedia } from '@/lib/socialPosts';

/** A small picture of a post's first photo or video. */
export function Thumb({ media, className }: { media?: SocialMedia; className?: string }) {
  if (!media) return className ? <span className={className} aria-hidden="true" /> : null;
  if (media.type === 'video') return <video className={className} src={`${storageUrl(media.path)}#t=0.5`} muted playsInline preload="metadata" aria-hidden="true" />;
  // eslint-disable-next-line @next/next/no-img-element
  return <img className={className} src={storageThumb(media.path, 200)} alt="" loading="lazy" />;
}
