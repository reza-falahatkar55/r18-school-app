import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const edge = fs.readFileSync('supabase/functions/student-photos/index.ts', 'utf8');
const migration = fs.readFileSync('supabase/migrations/20261227170000_r18_student_photo_storage_bucket.sql', 'utf8');

test('student photo endpoint validates the existing short-lived tenant token', () => {
  assert.match(edge, /from\("sa_student_photo_tokens"\)/);
  assert.match(edge, /\.gt\("expires_at"/);
  assert.match(edge, /\["admin", "teacher"\]/);
  assert.match(edge, /token\.class_ids\.includes/);
});

test('photo paths are server-derived from tenant, class and student IDs', () => {
  assert.match(edge, /expectedPath\(token\.tenant_id, String\(student\.class_id\), String\(student\.id\)\)/);
  assert.match(edge, /validPhotoPath\(token, row\)/);
  assert.match(edge, /crypto\.randomUUID\(\)/);
  assert.match(edge, /versionedPrefix/);
  assert.doesNotMatch(edge, /body\.photo_path|form\.get\("photo_path"\)/);
});

test('photo uploads are private JPEG files with a strict size cap', () => {
  assert.match(edge, /const BUCKET = "student-photos"/);
  assert.match(edge, /const MAX_FILE_BYTES = 256 \* 1024/);
  assert.match(edge, /file\.type !== "image\/jpeg"/);\n  assert.match(edge, /invalid_jpeg_signature/);
  assert.match(migration, /VALUES \('student-photos', 'student-photos', false, 262144/);
});

test('photo token last-used writes are throttled to five-minute intervals', () => {
  assert.match(edge, /Date\.now\(\) - lastUsed >= 5 \* 60 \* 1000/);
});

test('photo endpoint never returns a public storage URL', () => {
  assert.match(edge, /createSignedUrls\(/);
  assert.match(edge, /createSignedUrl\(/);
  assert.doesNotMatch(edge, /getPublicUrl\(/);
});

test('storage bucket migration refuses to activate without tenant/class policies', () => {
  for (const policy of [
    'r18_student_photos_tenant_class_select',
    'r18_student_photos_tenant_class_insert',
    'r18_student_photos_tenant_class_update',
    'r18_student_photos_tenant_class_delete',
  ]) assert.ok(migration.includes(policy), 'missing policy assertion: ' + policy);
});
