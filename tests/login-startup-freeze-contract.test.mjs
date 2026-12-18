import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const index = fs.readFileSync('index.html', 'utf8');
const schoolLink = fs.readFileSync('school-link-v2.html', 'utf8');

test('ordinary school launch does not auto-run Supabase session restoration', () => {
  const start = index.indexOf('const startupAuthParams=new URLSearchParams(window.location.search||\'\');');
  const end = index.indexOf('updateOfflineBadgeSafe();', start);
  assert.ok(start >= 0 && end > start, 'startup auth gate is present');
  const block = index.slice(start, end);
  assert.match(block, /shouldResumeAuthReturn=startupAuthParams\.get\('r18_auth_return'\)==='1'/);
  assert.match(block, /event==='SIGNED_IN'&&session&&shouldResumeAuthReturn/);
  assert.match(block, /if\(shouldResumeAuthReturn\)\s*\{\s*setTimeout\(async function\(\)/);
  const authEventBlock = block.slice(block.indexOf('sb.auth.onAuthStateChange'), block.indexOf('if(shouldResumeAuthReturn)'));
  assert.ok(authEventBlock.length > 0, 'auth event handler is present');
  assert.doesNotMatch(authEventBlock, /getSession\s*\(/, 'ordinary auth events must not start a session fetch');
});

test('one-time auth-return marker is consumed after successful session validation', () => {
  assert.match(index, /completedAuthUrl\.searchParams\.delete\('r18_auth_return'\)/);
  assert.match(index, /cleanUrl\.searchParams\.delete\('r18_auth_return'\)/);
});

test('school-link resolution preserves CacheStorage for every school', () => {
  assert.doesNotMatch(schoolLink, /clearStaleAppShell|caches\.(?:keys|open|delete)\s*\(/);
  assert.match(schoolLink, /\/functions\/v1\/r18-username-auth\/resolve-link/);
  assert.match(schoolLink, /location\.replace\(endpoint\+/);
});
test('application startup is idempotent when multiple DOM-ready hooks fire', () => {
  const initStart = index.indexOf('async function init(){');
  const initBody = index.slice(initStart, index.indexOf('async function refreshDastyarAfterReconnect', initStart));
  assert.match(initBody, /if\(window\.__r18InitStarted\)return;/);
  assert.match(initBody, /window\.__r18InitStarted=true;/);
});
