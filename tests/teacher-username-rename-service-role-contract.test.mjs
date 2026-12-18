import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const migration = readFileSync(
  new URL('../supabase/migrations/20261218133000_r18_fix_teacher_username_service_role_claims.sql', import.meta.url),
  'utf8'
);

test('teacher username rename accepts PostgREST 17 JWT claims role while retaining legacy compatibility', () => {
  assert.match(migration, /current_setting\('request\.jwt\.claims',\s*true\)/);
  assert.match(migration, /nullif\(current_setting\('request\.jwt\.claim\.role',\s*true\),\s*''\)/);
  assert.match(migration, /v_jwt_role\s*<>\s*'service_role'/);
});

test('teacher username rename retains tenant, teacher, collision and row-lock safeguards', () => {
  assert.match(migration, /a\.tenant_id\s*=\s*p_tenant_id/);
  assert.match(migration, /a\.app_role\s*=\s*'teacher'/);
  assert.match(migration, /FOR UPDATE/);
  assert.match(migration, /teacher username already exists in this school/);
  assert.match(migration, /teacher username is already assigned to another school membership/);
  assert.match(migration, /u\.tenant_id\s*=\s*p_tenant_id/);
});
