// Client content (migration 094): videos and photos social media clients send
// from their phones, and the finished posts Lauren sends back to approve.
// Pure: types and rules shared by the portal, admin and server.

export type ContentKind = 'video' | 'photo' | 'other';
export type UploadStatus = 'uploading' | 'new' | 'using' | 'used' | 'skipped' | 'failed';
export type PostStatus = 'draft' | 'sent' | 'approved' | 'changes' | 'posted';

/** A picture/stream for a OneDrive file: links last about an hour. */
export type ContentMedia = { thumb: string | null; src: string | null; web_url: string | null };

export type ContentUpload = {
  id: string;
  batch_id: string;
  note: string | null;
  file_name: string;
  size_bytes: number;
  mime: string | null;
  kind: ContentKind;
  status: UploadStatus;
  favorite: boolean;
  admin_note: string | null;
  project_id: string | null;
  created_at: string;
  uploaded_at: string | null;
  item_id: string | null;
  media?: ContentMedia | null;
};

export type PostFile = { item_id: string; name: string; mime: string | null; size: number };

export type PostHistory = { at: string; by: 'admin' | 'client'; action: string; note?: string | null };

export type ContentPost = {
  id: string;
  client_id: string;
  project_id: string | null;
  title: string;
  caption: string | null;
  platforms: string[];
  post_on: string | null;
  files: (PostFile & { media?: ContentMedia | null })[];
  source_ids: string[];
  status: PostStatus;
  client_note: string | null;
  history: PostHistory[];
  sent_at: string | null;
  approved_at: string | null;
  posted_at: string | null;
  post_url: string | null;
  created_at: string;
  /** Its own OneDrive folder (095): the clips and the finished edit. */
  folder_id?: string | null;
  folder_path?: string | null;
  folder_url?: string | null;
  /** Admin only: files in that folder other than the clips (finished edits). */
  found?: EditedFile[];
};

/** A file sitting in the client's Edited folder in OneDrive. */
export type EditedFile = PostFile & { media: ContentMedia; modified_at: string | null; in_post: string | null };

export const PLATFORMS = ['Instagram', 'TikTok', 'Facebook', 'LinkedIn', 'YouTube Shorts', 'Pinterest', 'X'] as const;

// What the phone's picker offers: camera roll videos and photos (HEIC included).
export const CONTENT_ACCEPT = 'video/*,image/*,.mov,.mp4,.m4v,.heic,.heif,.jpg,.jpeg,.png,.webp';
export const MAX_FILE_BYTES = 4 * 1024 ** 3; // 4 GB, a long 4K phone video
export const MAX_FILES = 30;

// Graph wants upload chunks in multiples of 320 KiB.
const UNIT = 320 * 1024;
export const DIRECT_CHUNK = UNIT * 64; // 20 MiB straight to OneDrive (fewer round trips on a phone)
export const PARALLEL_UPLOADS = 3; // files sent at once
export const PROXY_CHUNK = UNIT * 12; // 3.75 MiB through the site (Vercel's body limit is 4.5 MB)

export function kindOf(mime: string | null | undefined, name: string): ContentKind {
  const m = (mime ?? '').toLowerCase();
  if (m.startsWith('video/')) return 'video';
  if (m.startsWith('image/')) return 'photo';
  const ext = name.toLowerCase().split('.').pop() ?? '';
  if (['mov', 'mp4', 'm4v', 'avi', 'webm', 'mkv', '3gp'].includes(ext)) return 'video';
  if (['jpg', 'jpeg', 'png', 'heic', 'heif', 'webp', 'gif', 'dng', 'tif', 'tiff'].includes(ext)) return 'photo';
  return 'other';
}

export function contentFileProblem(f: { name: string; size: number; type?: string }): string | null {
  if (kindOf(f.type, f.name) === 'other') return `${f.name} isn’t a video or photo.`;
  if (f.size <= 0) return `${f.name} is empty.`;
  if (f.size > MAX_FILE_BYTES) return `${f.name} is over 4 GB. Trim it or send it in parts.`;
  return null;
}

export function sizeLabel(bytes: number): string {
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(1)} GB`;
  if (bytes >= 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(bytes < 10 * 1024 * 1024 ? 1 : 0)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

/** What the client sees about something they sent. */
export const CLIENT_UPLOAD_LABEL: Record<UploadStatus, string> = {
  uploading: 'Uploading',
  new: 'Sent',
  using: 'Lauren’s Using This',
  used: 'Used In A Post',
  skipped: 'Saved For Later',
  failed: 'Didn’t Finish Uploading',
};

export const ADMIN_UPLOAD_LABEL: Record<UploadStatus, string> = {
  uploading: 'Uploading',
  new: 'New',
  using: 'Using',
  used: 'Used',
  skipped: 'Skipped',
  failed: 'Upload failed',
};

export const POST_LABEL: Record<PostStatus, string> = {
  draft: 'Draft',
  sent: 'Waiting on them',
  approved: 'Approved',
  changes: 'Changes asked',
  posted: 'Posted',
};

export const CLIENT_POST_LABEL: Record<PostStatus, string> = {
  draft: 'Draft',
  sent: 'Ready For You',
  approved: 'Approved',
  changes: 'Changes Requested',
  posted: 'Posted',
};

/** Windows/OneDrive-safe folder or file name. */
export function safeName(raw: string, fallback = 'Client'): string {
  const s = raw.replace(/["*:<>?/\\|#%\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim().replace(/[. ]+$/, '');
  return (s || fallback).slice(0, 80);
}

export function clientFolderName(c: { full_name?: string | null; company_name?: string | null; email?: string | null }): string {
  const name = c.full_name?.trim() || c.email?.split('@')[0] || 'Client';
  const company = c.company_name?.trim();
  return safeName(company && company.toLowerCase() !== name.toLowerCase() ? `${name} (${company})` : name);
}

/** "2026-12" in Dallas. */
export function monthFolder(d = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Chicago', year: 'numeric', month: '2-digit' }).formatToParts(d);
  return `${parts.find((p) => p.type === 'year')?.value}-${parts.find((p) => p.type === 'month')?.value}`;
}
