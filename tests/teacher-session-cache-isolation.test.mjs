import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');

test('successful login creates a new auth-context generation and waits for dashboard navigation before baseline reload', () => {
  assert.match(html, /window\.__r18AuthContextGeneration=\(Number\(window\.__r18AuthContextGeneration\)\|\|0\)\+1/);
  assert.match(html, /const loginContextStillCurrent=function\(\)/);
  const loginContextStart = html.indexOf('const loginContextStillCurrent=function()');
  const navigationWaitStart = html.indexOf('await new Promise(function(resolve){', loginContextStart);
  const reloadStart = html.indexOf('await reloadAll();', navigationWaitStart);
  assert.ok(loginContextStart >= 0 && navigationWaitStart > loginContextStart && reloadStart > navigationWaitStart);
  const waitBlock = html.slice(navigationWaitStart, reloadStart);
  assert.match(waitBlock, /requestAnimationFrame\(function\(\)\{requestAnimationFrame\(resolve\);\}\);/);
  assert.match(waitBlock, /setTimeout\(resolve,80\)/);
  assert.match(html.slice(reloadStart, reloadStart + 180), /await reloadAll\(\);\s*if\(!loginContextStillCurrent\(\)\|\|!loginAttemptIsCurrent\(\)\)return;/);
});

test('logout invalidates the active account and class UI before bounded local sign-out', () => {
  const logoutStart = html.indexOf('async function doLogout()');
  assert.notEqual(logoutStart, -1);
  const logoutEnd = html.indexOf('function closeR18AttendanceClassContext', logoutStart);
  const logoutBody = html.slice(logoutStart, logoutEnd);
  assert.match(logoutBody, /__r18AuthContextGeneration/);
  assert.ok(logoutBody.indexOf('__r18AuthContextGeneration') < logoutBody.indexOf('user=null'));
  assert.ok(logoutBody.indexOf('user=null') < logoutBody.indexOf('authClient.signOut'));
  assert.match(logoutBody, /authClient\.signOut\(\{scope:'local'\}\)/);
  assert.match(logoutBody, /setTimeout\(function\(\)\{resolve\(\{__r18LogoutTimeout:true\}\);\},3500\)/);
  assert.match(logoutBody, /authClient\.storage\.removeItem\(authStorageKey\)/);
  assert.doesNotMatch(logoutBody, /queueR18AuthMutation/);
  assert.match(logoutBody, /appRoot\.classList\.add\('hidden'\)/);
  assert.match(logoutBody, /loginRoot\.classList\.remove\('hidden'\)/);
  assert.match(logoutBody, /target\.searchParams\.delete\('r18_auth_return'\)/);
  assert.match(logoutBody, /window\.__r18OfflineSessionActive=false/);
  assert.doesNotMatch(logoutBody, /localStorage\.removeItem\('r18_offline_auth_v1'\)/);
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
