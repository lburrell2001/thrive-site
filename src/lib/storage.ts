const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL;
const BUCKET = "course-media";

export function storageUrl(path: string) {
  return `${SUPABASE_URL}/storage/v1/object/public/${BUCKET}/${path}`;
}

// Resized copy of any stored image — uploads can be several MB.
export function storageThumb(path: string, width: number) {
  return `${SUPABASE_URL}/storage/v1/render/image/public/${BUCKET}/${path}?width=${width}&resize=contain&quality=78`;
}

// Project helpers (slug-based)
export function projectCover(slug: string) {
  return storageUrl(`work/${slug}-cover.jpg`);
}

// Resized copy of a cover for cards and strips — originals run up to ~20 MB.
export function projectCoverThumb(slug: string, width = 640) {
  return `${SUPABASE_URL}/storage/v1/render/image/public/${BUCKET}/work/${slug}-cover.jpg?width=${width}&resize=contain&quality=75`;
}

// The same cover at several widths for srcset, so retina screens get a sharp
// copy and phones a light one. The resizer never enlarges past the original.
export function projectCoverSrcSet(slug: string, widths = [800, 1400, 2000, 2800]) {
  return widths.map((w) => `${projectCoverThumb(slug, w)} ${w}w`).join(", ");
}

// 1200×630 copy of the cover for link previews. Some original covers are
// ~20 MB, which iMessage, Instagram and Facebook won't fetch.
export function projectCoverOg(slug: string) {
  return `${SUPABASE_URL}/storage/v1/render/image/public/${BUCKET}/work/${slug}-cover.jpg?width=1200&height=630&resize=cover&quality=80`;
}

export function projectGallery(slug: string, file: string) {
  return storageUrl(`projects/${slug}/gallery/${file}`);
}

// Case-study image src → URL. "storage:<path>" is a course-media file served
// resized; anything else is a public path used as is.
export function caseImageUrl(src: string, width = 1600) {
  if (!src.startsWith("storage:")) return src;
  const path = src.slice("storage:".length);
  if (/\.(mp4|webm|mov)$/i.test(path)) return storageUrl(path);
  return `${SUPABASE_URL}/storage/v1/render/image/public/${BUCKET}/${path}?width=${width}&resize=contain&quality=78`;
}
