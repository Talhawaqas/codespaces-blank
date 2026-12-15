-- Rollback for fj_0001_init.sql. Drops ONLY the founder-archive tables. Take an encrypted backup first
-- (POST /api/admin/founders-journey {action:"backup"}): this deletes the archive's contents.
drop table if exists fj_links, fj_milestone_revisions, fj_milestones, fj_chapters, fj_excerpts, fj_source_versions, fj_sources, fj_access_grants, fj_reading_progress, fj_import_jobs, fj_audit cascade;
