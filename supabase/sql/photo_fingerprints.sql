-- Fingerprints contain compact image statistics, not photo bytes. Keep the
-- existing service-role-only upload table and its RLS/access grants unchanged.
alter table public.classroom_uploads add column if not exists fingerprint jsonb;
