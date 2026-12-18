import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');

test('successful login creates a new auth-context generation for background work', () => {
  assert.match(html, /window\.__r18AuthContextGeneration=\(Number\(window\.__r18AuthContextGeneration\)\|\|0\)\+1/);
  assert.match(html, /const loginContextStillCurrent=function\(\)/);
  assert.match(html, /if\(!loginContextStillCurrent\(\)\)return;\s*await new Promise\(function\(resolve\)\{[\s\S]*?requestAnimationFrame\(function\(\)\{requestAnimationFrame\(resolve\);\}\);[\s\S]*?\}\);\s*if\(!loginContextStillCurrent\(\)\)return;\s*await reloadAll\(\);\s*if\(!loginContextStillCurrent\(\)\)return;/);
});

test('logout invalidates pending account work before awaiting sign-out', () => {
  const logoutStart = html.indexOf('async function doLogout()');
  assert.notEqual(logoutStart, -1);
  const logoutBody = html.slice(logoutStart, logoutStart + 650);
  assert.match(logoutBody, /__r18AuthContextGeneration/);
  assert.ok(logoutBody.indexOf('__r18AuthContextGeneration') < logoutBody.indexOf('await sb.auth.signOut'));
});

test('reloadAll rejects responses from a previous user or account generation in the same tenant', () => {
  const reloadStart = html.indexOf('async function reloadAll()');
  assert.notEqual(reloadStart, -1);
  const reloadBody = html.slice(reloadStart, reloadStart + 14500);
  assert.match(reloadBody, /fullReloadAuthGeneration/);
  assert.match(reloadBody, /fullReloadUser=user\|\|null/);
  assert.match(reloadBody, /user===fullReloadUser/);
  assert.match(reloadBody, /if\(!fullReloadContextIsCurrent\(\)\)return false/);
  assert.match(reloadBody, /await collectOfflineOnlyStudents\(serverList\);\s*if\(!fullReloadContextIsCurrent\(\)\)return false/);
});
