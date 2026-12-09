-- 086: Website Check and applications.
-- contact_inquiries.site_audit: what a Website Check lead told us, plus the
--   automatic first look at their site (src/lib/siteAudit.ts).
-- crm_deals.recommended_package: the package their application points to
--   (src/lib/application.ts). Internal only. Safe to re-run.

alter table public.contact_inquiries add column if not exists site_audit jsonb;
alter table public.crm_deals add column if not exists recommended_package text;

notify pgrst, 'reload schema';
