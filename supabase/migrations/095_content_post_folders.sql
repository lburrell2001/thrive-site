-- 095: every post (an "edit") gets its own OneDrive folder,
-- Thrive Content/<client>/Posts/<post name>/. Starting an edit moves the
-- client's clips into it; Lauren exports the finished file into the same folder
-- (or uploads it from her phone) and the post picks it up from there.

alter table content_posts add column if not exists folder_id text;
alter table content_posts add column if not exists folder_path text;
alter table content_posts add column if not exists folder_url text;
