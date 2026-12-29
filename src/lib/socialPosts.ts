// Thrive's own Instagram and Facebook posts (migration 102): types and the
// rules both the editor and the server check. Pure. The limits are Meta's.

export type Platform = 'instagram' | 'facebook';
export const PLATFORMS: Platform[] = ['instagram', 'facebook'];
export const PLATFORM_LABEL: Record<Platform, string> = { instagram: 'Instagram', facebook: 'Facebook' };

export type Shape = 'original' | 'portrait' | 'square' | 'landscape';
export const SHAPES: { id: Shape; label: string; size: [number, number] | null }[] = [
  { id: 'portrait', label: 'Portrait 4:5', size: [1080, 1350] },
  { id: 'square', label: 'Square', size: [1080, 1080] },
  { id: 'landscape', label: 'Landscape', size: [1080, 566] },
  { id: 'original', label: 'As is', size: null },
];

export type SocialMedia = { path: string; type: 'image' | 'video'; width: number; height: number; duration?: number | null; alt?: string };
export type PostStatus = 'draft' | 'scheduled' | 'publishing' | 'posted' | 'partial' | 'failed';
export const STATUS_LABEL: Record<PostStatus, string> = {
  draft: 'Draft', scheduled: 'Scheduled', publishing: 'Posting…', posted: 'Posted', partial: 'Partly posted', failed: 'Didn’t post',
};

export type PlatformResult = {
  state: 'working' | 'sending' | 'posted' | 'failed';
  id?: string; url?: string | null; error?: string;
  /** Meta never answered, so it may have gone out after all. */
  unsure?: boolean;
  container?: string; children?: string[]; since?: string;
};
export type Results = Partial<Record<Platform, PlatformResult>>;

export type SocialPost = {
  id: string; caption: string; platforms: Platform[]; shape: Shape; media: SocialMedia[];
  status: PostStatus; scheduled_at: string | null; posted_at: string | null; results: Results; created_at: string;
};
export type PostInput = Pick<SocialPost, 'caption' | 'platforms' | 'shape' | 'media'>;

export type Connection = {
  configured: boolean; problem: string | null; page: string | null; instagram: string | null; expires_at: string | null;
};

export const MAX_MEDIA = 10;
export const IMAGE_MAX = 25 * 1024 * 1024;
export const VIDEO_MAX = 300 * 1024 * 1024;
export const UPLOAD_TYPES: Record<string, string> = {
  'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'video/mp4': 'mp4', 'video/quicktime': 'mov',
};
export const MEDIA_PATH = /^social\/[0-9a-f-]{36}\.(jpg|png|webp|mp4|mov)$/;
export const mediaType = (path: string): SocialMedia['type'] => (/\.(mp4|mov)$/.test(path) ? 'video' : 'image');

export const editable = (s: PostStatus) => s === 'draft' || s === 'scheduled' || s === 'failed';
const count = (text: string, re: RegExp) => (text.match(re) ?? []).length;
export const hashtags = (text: string) => count(text, /(^|\s)#[\p{L}\p{N}_]+/gu);

/** Why it can't go out as it is; empty when it can. */
export function postProblems(post: PostInput): string[] {
  const out: string[] = [];
  const ig = post.platforms.includes('instagram');
  const videos = post.media.filter((m) => m.type === 'video');
  if (!post.platforms.length) out.push('Pick Instagram, Facebook or both.');
  if (!post.media.length && ig) out.push('Instagram needs a photo or a video.');
  if (!post.media.length && !ig && !post.caption.trim()) out.push('Write something or add a photo.');
  if (videos.length && post.media.length > 1) out.push('Use one video by itself, or photos only.');
  if (post.media.length > MAX_MEDIA) out.push(`Use up to ${MAX_MEDIA} photos.`);
  if (ig) {
    if ([...post.caption].length > 2200) out.push('Instagram captions can be up to 2,200 characters.');
    if (hashtags(post.caption) > 30) out.push('Instagram allows up to 30 hashtags.');
    if (count(post.caption, /(^|\s)@[\w.]+/g) > 20) out.push('Instagram allows up to 20 @ mentions.');
    if (post.shape === 'original' && post.media.some((m) => m.type === 'image' && (m.width / m.height < 0.799 || m.width / m.height > 1.911))) {
      out.push('A photo is too tall or too wide for Instagram as it is. Pick a shape to crop it.');
    }
    const long = videos[0]?.duration;
    if (long && (long < 3 || long > 900)) out.push('Instagram videos have to be between 3 seconds and 15 minutes.');
  }
  return out;
}

/** The day and time it belongs to on the calendar. */
export const postTime = (p: Pick<SocialPost, 'posted_at' | 'scheduled_at'>) => p.posted_at ?? p.scheduled_at;

/** Where it stands once every platform has finished. */
export function finalStatus(platforms: Platform[], results: Results): 'posted' | 'partial' | 'failed' {
  const done = platforms.filter((x) => results[x]?.state === 'posted').length;
  return done === platforms.length ? 'posted' : done ? 'partial' : 'failed';
}

/** The first line, for lists. */
export const postTitle = (p: Pick<SocialPost, 'caption' | 'media'>) =>
  p.caption.trim().split('\n')[0].slice(0, 90) || (p.media[0]?.type === 'video' ? 'Video with no caption' : p.media.length ? 'Photo with no caption' : 'Empty draft');
