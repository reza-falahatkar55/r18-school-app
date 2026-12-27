# R18 student photo storage release checklist

## Verified against the connected Data-Test project

- The app school-config.js points to project svuvynvbvyerlnjbljbm (Dastyar-R18-Data-Test).
- The project has sa_student_photo_tokens, sa_students.photo_path, and four tenant/class-scoped Storage policies for bucket student-photos.
- The student-photos bucket was absent from storage.buckets.
- The student-photos Edge Function was absent from the deployed function list.
- The app client contract is multipart upload (token, student_id, file) and JSON list/delete actions.

## Prepared in this branch

- supabase/functions/student-photos/index.ts validates the existing 12-hour token, enforces tenant and teacher class scope, stores JPEG files at a server-derived tenant/class/student path, and returns signed URLs only.
- supabase/migrations/20261227170000_r18_student_photo_storage_bucket.sql creates the private JPEG bucket only if absent and refuses to proceed unless all four existing storage policies are present.
- tests/student-photo-storage-contract.test.mjs checks token validation, tenant/class path derivation, private signed URLs, and upload limits.

## Release gate

This branch intentionally does not deploy the Edge Function or run the bucket migration against the connected project. Those are live backend changes. Apply the migration first, then deploy the Edge Function with verify_jwt=false (the endpoint validates its own 12-hour photo token), then verify upload/list/delete using one teacher in an assigned class, one teacher outside that class, and two separate tenants. Keep existing local photo data untouched until server round-trip and local-cache read-back pass.

## Still requiring physical-device acceptance

- First online class open and persisted IndexedDB snapshot read-back.
- Offline attendance edit, reconnect, automatic queue drain, and second-device verification.
- Concurrent attendance edit/delete conflict resolution across two devices.
- Teacher logout/class switch and repeated class entry without freeze.
- Two-tenant cache and photo isolation.
