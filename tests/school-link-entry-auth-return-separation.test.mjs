import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const resolver = fs.readFileSync('supabase/functions/r18-username-auth/index.ts', 'utf8');
const app = fs.readFileSync('index.html', 'utf8');

test('resolving a school link restores tenant context without triggering auth-return startup', () => {
  const start = resolver.indexOf('async function handleResolveSchoolLink');
  const end = resolver.indexOf('\nasync function handleDirectLogin', start);
  assert.ok(start >= 0 && end > start, 'school link resolver exists');
  const block = resolver.slice(start, end);
  assert.match(block, /target\.searchParams\.set\("r18_tenant_context", "1"\)/);
  assert.doesNotMatch(block, /target\.searchParams\.set\("r18_auth_return", "1"\)/);
  assert.match(app, /const shouldResumeAuthReturn=startupAuthParams\.get\('r18_auth_return'\)==='1'/);
});
