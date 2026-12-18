import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const html = fs.readFileSync('index.html', 'utf8');

test('teacher cache is scoped before the first dashboard render', () => {
  const helperStart = html.indexOf('function scopeR18TeacherCacheForActiveUser()');
  const helperEnd = html.indexOf('\nfunction subjectsFor(', helperStart);
  assert.ok(helperStart >= 0 && helperEnd > helperStart);
  const helper = html.slice(helperStart, helperEnd);
  assert.match(helper, /allowedClassIds/);
  assert.match(helper, /cache\.classes=/);
  assert.match(helper, /cache\.students=/);
  for (const key of ['attendance', 'scores', 'competencies', 'activities', 'evaluations', 'discipline', 'finance', 'student_guidance', 'parent_contacts']) {
    assert.match(helper, new RegExp("'" + key + "'"));
  }
  assert.match(helper, /cache\.documents=cache\.documents\.filter/);
  assert.doesNotMatch(helper, /\.from\s*\(|localStorage\.setItem|saveSnapshot/);

  const loginStart = html.indexOf('async function doLogin()');
  const loginEnd = html.indexOf('\nasync function doLogout()', loginStart);
  const login = html.slice(loginStart, loginEnd);
  const scopeAt = login.indexOf('scopeR18TeacherCacheForActiveUser()');
  const dashboardAt = login.indexOf("if(typeof go==='function') go('dashboard')");
  assert.ok(scopeAt >= 0 && dashboardAt > scopeAt, 'teacher cache must be scoped before dashboard navigation');
});

test('local snapshot merges cannot reintroduce whole-school rows into a teacher cache', () => {
  const mergeStart = html.indexOf('function mergeLocalSchoolCacheIntoMemory()');
  const mergeEnd = html.indexOf('\nvar LOCAL_IMPORT_TOMBSTONE_KEY', mergeStart);
  assert.ok(mergeStart >= 0 && mergeEnd > mergeStart);
  const merge = html.slice(mergeStart, mergeEnd);
  assert.match(merge, /scopeR18TeacherCacheForActiveUser\(\)/);
});
