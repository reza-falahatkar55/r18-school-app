import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');

test('successful login creates a new auth-context generation for background work', () => {
  assert.match(html, /window\.__r18AuthContextGeneration=\(Number\(window\.__r18AuthContextGeneration\)\|\|0\)\+1/);
  assert.match(html, /const loginContextStillCurrent=function\(\)/);
  assert.match(html, /if\(!loginContextStillCurrent\(\)\)return;\s*await reloadAll\(\);\s*if\(!loginContextStillCurrent\(\)\)return;/);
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


test('teacher cache and offline snapshots are isolated by tenant and stable account identity', () => {
  assert.match(html, /function r18SnapshotAccountScope\(activeUser\)/);
  assert.match(html, /current\.account_id\|\|current\.r18_account_id\|\|current\.id\|\|current\.username/);
  assert.match(html, /return scope\?'dastyar_teacher_snapshot_v1_'/);
  assert.match(html, /return scope\?'__dastyar_teacher_snapshot__'/);
  assert.match(html, /saveSnapshot:function\(value,scopeKey\)/);
  assert.match(html, /loadSnapshot:function\(scopeKey\)/);
  assert.match(html, /if\(role==='teacher'\)\{\s*try\{await r18PrepareCacheForAccount\(u,networkFailed\)/);
  assert.match(html, /u=\{data:\[currentUser\],error:null,local:true\}/);
  const mergeStart = html.indexOf('function mergeLocalSchoolCacheIntoMemory()');
  const mergeEnd = html.indexOf('var LOCAL_', mergeStart);
  const merge = html.slice(mergeStart, mergeEnd);
  assert.match(merge, /r18CurrentSchoolSnapshotLocalKey\(\)/);
  assert.doesNotMatch(merge, /localStorage\.getItem\('dastyar_school_snapshot_v1'\)/);
});

test('teacher cache activation clears a prior account before a new account baseline loads', () => {
  const start = html.indexOf('async function r18PrepareCacheForAccount(activeUser,restoreAccountSnapshot)');
  const end = html.indexOf('async function restoreOfflineSnapshot()', start);
  const helper = html.slice(start, end);
  assert.match(helper, /if\(!activeUser\|\|String\(activeUser\.role\|\|''\)!=='teacher'\)return true/);
  assert.match(helper, /arrays\.forEach\(function\(name\)\{cache\[name\]=snapshot&&Array\.isArray\(snapshot\[name\]\)\?snapshot\[name\]\.slice\(\):\[\];\}\)/);
  assert.match(helper, /cache\.users=\[activeUser\]/);
  assert.match(helper, /r18CurrentSchoolSnapshotStoreKey\(activeUser\)/);
});
