-- Create the private student photo bucket used by the existing tenant/class-scoped
-- storage policies. This is additive and preserves any existing objects or settings.
BEGIN;
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('student-photos', 'student-photos', false, 262144, ARRAY['image/jpeg']::text[])
ON CONFLICT (id) DO NOTHING;

DO $check$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='storage' AND tablename='objects' AND policyname='r18_student_photos_tenant_class_select')
     OR NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='storage' AND tablename='objects' AND policyname='r18_student_photos_tenant_class_insert')
     OR NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='storage' AND tablename='objects' AND policyname='r18_student_photos_tenant_class_update')
     OR NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='storage' AND tablename='objects' AND policyname='r18_student_photos_tenant_class_delete') THEN
    RAISE EXCEPTION 'R18 student photo storage policies are incomplete; refusing to enable photo storage';
  END IF;
END
$check$;
COMMIT;
