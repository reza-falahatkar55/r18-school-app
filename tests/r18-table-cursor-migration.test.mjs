import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const sql = fs.readFileSync('supabase/migrations/20261216204758_r18_table_scoped_sync_cursors.sql', 'utf8');
const scopedSql = fs.readFileSync('supabase/migrations/20261216210435_r18_table_scoped_sync_cursors_active_tables_only.sql', 'utf8');

test('table watermark RPC authenticates a scoped sync token and returns the tenant pulse', () => {
  assert.match(sql, /FUNCTION public\.get_sa_sync_table_watermarks\(p_token text\)/);
  assert.match(sql, /SECURITY DEFINER/);
  assert.match(sql, /SET search_path TO ''/);
  assert.match(sql, /SYNC_AUTH_REQUIRED/);
  assert.match(sql, /SYNC_AUTH_INVALID_OR_EXPIRED/);
  assert.match(sql, /FROM public\.sa_sync_pulse/);
  assert.match(sql, /allowed\.table_name <> 'sa_users'/, 'teacher watermark list must not expose other users');
});

test('table delta RPC applies independent cursors and per-table pagination', () => {
  assert.match(sql, /FUNCTION public\.get_sa_sync_changes_by_table/);
  assert.match(sql, /p_cursors jsonb/);
  assert.match(sql, /p_limit_per_table integer/);
  assert.match(sql, /PARTITION BY c\.table_name ORDER BY c\.seq/);
  assert.match(sql, /r\.row_num <= v_limit/);
  assert.match(sql, /c\.seq > cur\.after_seq/);
  assert.match(sql, /c\.scope_class_ids && v_class_ids/);
  assert.match(sql, /GRANT EXECUTE ON FUNCTION public\.get_sa_sync_changes_by_table\(text, jsonb, integer\) TO authenticated, service_role/);
  assert.match(sql, /REVOKE ALL ON FUNCTION public\.get_sa_sync_changes_by_table\(text, jsonb, integer\) FROM PUBLIC, anon/);
});

test('new RPCs preserve compatibility by adding functions rather than replacing the legacy RPC', () => {
  assert.doesNotMatch(sql, /DROP FUNCTION/i);
  assert.doesNotMatch(sql, /ALTER TABLE/i);
  assert.doesNotMatch(sql, /CREATE TRIGGER/i);
  assert.doesNotMatch(sql, /DROP POLICY/i);
  assert.match(sql, /get_sa_sync_table_watermarks/);
  assert.match(sql, /get_sa_sync_changes_by_table/);
});

test('table-scoped Delta only returns events for explicitly hydrated cursor keys', () => {
  assert.match(scopedSql, /WHERE COALESCE\(p_cursors, '\{\}'::jsonb\) \? a\.table_name/);
  assert.match(scopedSql, /JOIN cursors AS cur ON cur\.table_name = c\.table_name/);
  assert.doesNotMatch(scopedSql, /FROM allowed AS a\s*$/m, 'cursor set must be filtered, not default every table to zero');
});
