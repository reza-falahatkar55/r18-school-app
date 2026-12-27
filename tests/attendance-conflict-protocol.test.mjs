import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const html = fs.readFileSync('index.html', 'utf8');
const revisionMigration = fs.readFileSync(
  'supabase/migrations/20261227183000_r18_attendance_optimistic_concurrency.sql',
  'utf8'
);
const atomicMigration = fs.readFileSync(
  'supabase/migrations/20261227190000_r18_attendance_atomic_conflict_safe_deletes.sql',
  'utf8'
);

function section(startMarker, endMarker) {
  const start = html.indexOf(startMarker);
  const end = html.indexOf(endMarker, start);
  assert.ok(start >= 0 && end > start, `missing source section: ${startMarker}`);
  return html.slice(start, end);
}

test('attendance revision migration is additive and keeps legacy writes compatible', () => {
  assert.match(revisionMigration, /ADD COLUMN IF NOT EXISTS revision bigint NOT NULL DEFAULT 1/);
  assert.match(revisionMigration, /ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT clock_timestamp\(\)/);
  assert.match(revisionMigration, /CREATE TRIGGER r18_attendance_revision_bump/);
  assert.match(revisionMigration, /NEW\.revision := COALESCE\(OLD\.revision, 0\) \+ 1/);
  assert.doesNotMatch(revisionMigration, /DROP TABLE|TRUNCATE|DELETE FROM public\.sa_attendance/i);
});

test('server RPC is invoker-only, tenant-scoped, revision-checked, and not executable by anon', () => {
  assert.match(revisionMigration, /SECURITY INVOKER/);
  assert.match(revisionMigration, /auth\.uid\(\) IS NULL/);
  assert.match(revisionMigration, /p_tenant_id IS DISTINCT FROM dastyar_private\.current_tenant_id\(\)/);
  assert.match(revisionMigration, /REVOKE ALL ON FUNCTION public\.r18_apply_attendance_batch\(uuid, jsonb\) FROM anon/);
  assert.match(revisionMigration, /GRANT EXECUTE ON FUNCTION public\.r18_apply_attendance_batch\(uuid, jsonb\) TO authenticated/);
  assert.doesNotMatch(revisionMigration, /SECURITY DEFINER/);
});

test('atomic RPC preflights every update and delete before applying any write', () => {
  assert.match(atomicMigration, /SECURITY INVOKER/);
  assert.match(atomicMigration, /pg_advisory_xact_lock/);
  assert.match(atomicMigration, /FOR UPDATE/);
  assert.match(atomicMigration, /expected_revision bigint/);
  assert.match(atomicMigration, /p_deletes jsonb DEFAULT '\[\]'::jsonb/);
  const conflictGate = atomicMigration.indexOf('IF jsonb_array_length(v_conflicts) > 0 THEN');
  const firstWrite = atomicMigration.indexOf('INSERT INTO public.sa_attendance AS target', conflictGate);
  const applyComment = atomicMigration.indexOf('-- Apply all rows only after the complete preflight has passed.');
  assert.ok(conflictGate > 0 && applyComment > conflictGate && firstWrite > applyComment,
    'conflicts must return before any batch write begins');
  assert.match(atomicMigration, /target\.revision\s*=\s*v_row\.expected_revision/);
  assert.match(atomicMigration, /target\.revision\s*=\s*v_delete\.expected_revision/);
  assert.match(atomicMigration, /already_absent/);
  assert.doesNotMatch(atomicMigration, /SECURITY DEFINER|DROP TABLE|TRUNCATE/i);
});

test('online attendance save uses only the atomic RPC and captures a base revision', () => {
  const save = section('async function saveAttendance(){', 'async function loadAttHistory(){');
  assert.match(save, /expected_revision:existingRevision/);
  assert.match(save, /r18HydrateAttendanceRevisions\(rows,classId,date,tenantId\)/);
  assert.match(save, /sb\.rpc\('r18_apply_attendance_batch'/);
  assert.match(save, /p_tenant_id:tenantId,p_rows:rows,p_deletes:\[\]/);
  assert.doesNotMatch(save, /\.from\(['"]sa_attendance['"]\)\.upsert\(/);
  assert.doesNotMatch(save, /on_conflict=tenant_id,id/);
  assert.match(save, /r18QueueAttendanceConflictIntent\(classId,date,rows\)/);
  assert.match(save, /r18AttendanceConflictMessage\(conflicts\)/);
});

test('offline attendance flush uses atomic RPC, skips unresolved conflicts, and verifies read-back', () => {
  const flush = section('async function flushPendingAttendanceToServer(){', 'var __dastyarAttendanceFlushPromise=null;');
  assert.match(flush, /if\(item\.conflict===true\)\{remain\.push\(item\);continue;\}/);
  assert.match(flush, /p_tenant_id:tenantId,p_rows:rows,p_deletes:deleteOps/);
  assert.match(flush, /\/rest\/v1\/rpc\/r18_apply_attendance_batch/);
  assert.match(flush, /select=tenant_id,id,student_id,class_id,date,status,revision,updated_at/);
  assert.match(flush, /r18MarkAttendanceQueueConflict\(item\.class_id,item\.date,conflicts\)/);
  assert.doesNotMatch(flush, /method:'DELETE'/);
  assert.doesNotMatch(flush, /on_conflict=tenant_id,id/);
  assert.doesNotMatch(flush, /writeUrl=base/);
});

test('both attendance deletion entry points store the row revision and never issue an unguarded DELETE', () => {
  const enqueue = section('function enqueuePendingAttendanceDelete(', 'function hasPendingAttendanceDelete(');
  const clear = section('async function clearAttendance(', 'async function deleteAttendanceRecord(');
  const historyDelete = section('async function deleteAttendanceRecord(', 'var __r18AttendanceLoadSequence=');
  assert.match(enqueue, /deleteExpected/);
  assert.match(enqueue, /expected_revision:revision/);
  assert.match(clear, /enqueuePendingAttendanceDelete\(classId,date,studentId,deleteBaseRow\)/);
  assert.match(historyDelete, /enqueuePendingAttendanceDelete\(row\.class_id,row\.date,row\.student_id,deleteBaseRow\)/);
  assert.doesNotMatch(historyDelete, /\.from\(['"]sa_attendance['"]\)\.delete\(/);
});

test('conflicts retain local intent but display server rows until the user explicitly resaves', () => {
  assert.match(html, /function r18QueueAttendanceConflictIntent\(/);
  assert.match(html, /function r18MarkAttendanceQueueConflict\(/);
  assert.match(html, /conflictDetails/);
  assert.match(html, /pendingItem\.conflict!==true/);
  assert.match(html, /برای اعمال انتخاب محلی، وضعیت را دوباره انتخاب و «ذخیره» را بزنید/);
  assert.match(html, /if\(pendingItem\.conflict!==true\)\(pendingItem\.rows\|\|\[\]\)\.forEach/);
});

test('legacy bulk-delete queue entries are retained instead of deleting newer server rows blindly', () => {
  const flush = section('async function flushPendingAttendanceToServer(){', 'var __dastyarAttendanceFlushPromise=null;');
  assert.match(flush, /if\(item\.deleteAll\)/);
  assert.match(flush, /صف حذف گروهی قدیمی تا تعیین نسخه پایه اجرا نشد/);
  assert.doesNotMatch(flush, /if\(item\.deleteAll\)\{\s*var du=base/);
});

test('a persisted attendance conflict is announced again when its class/date is reopened', () => {
  const ui = section('function loadAttendanceUI(){', 'function attendanceAwaitWithTimeout(');
  assert.match(ui, /item\.conflict===true/);
  assert.match(ui, /window\.__r18AttendanceConflictNoticeKeys/);
  assert.match(ui, /toast\(r18AttendanceConflictMessage\(pending\.conflictDetails\|\|\[\]\)\)/);
});

const naturalKeyMigration = fs.readFileSync(
  'supabase/migrations/20261227200000_r18_attendance_natural_key_guard.sql',
  'utf8'
);

test('attendance RPC rejects an id paired with another student, class, or date before writing', () => {
  assert.match(naturalKeyMigration, /v_existing\.student_id IS DISTINCT FROM v_row\.student_id/);
  assert.match(naturalKeyMigration, /v_existing\.class_id IS DISTINCT FROM v_row\.class_id/);
  assert.match(naturalKeyMigration, /v_existing\.date IS DISTINCT FROM v_row\.date/);
  const conflictGate = naturalKeyMigration.indexOf('IF jsonb_array_length(v_conflicts) > 0 THEN');
  const firstWrite = naturalKeyMigration.indexOf('INSERT INTO public.sa_attendance AS target', conflictGate);
  assert.ok(conflictGate > 0 && firstWrite > conflictGate,
    'mismatched logical identity must be returned as a conflict before any write');
});

test('attendance RPC rejects duplicate logical student/class/date operations in one batch', () => {
  assert.match(naturalKeyMigration, /GROUP BY student_id,class_id,date\s+HAVING count\(\*\) > 1/);
  assert.match(naturalKeyMigration, /JOIN jsonb_to_recordset\(p_deletes\) AS d\(student_id text,class_id text,date text\)\s+USING\(student_id,class_id,date\)/);
  assert.match(naturalKeyMigration, /duplicate or overlapping attendance operations/);
});
