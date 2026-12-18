import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const html = fs.readFileSync('index.html', 'utf8');
const start = html.indexOf('function dastyarStudentFetchScope()');
const end = html.indexOf('\nfunction studentMatchKey', start);
assert.ok(start >= 0 && end > start, 'teacher student hydration helper must exist');
const helper = html.slice(start, end);
const reloadStart = html.indexOf('async function reloadAll()');
const reloadEnd = html.indexOf('\nfunction setRole(', reloadStart);
assert.ok(reloadStart >= 0 && reloadEnd > reloadStart, 'reloadAll must exist');
const reload = html.slice(reloadStart, reloadEnd);

test('teacher student hydration is scoped to assigned class IDs', () => {
  assert.match(helper, /query=query\.in\('class_id',Array\.from\(allowedClassIds\)\)/);
  assert.match(helper, /requestScope=dastyarStudentFetchScope\(\)/);
  assert.match(helper, /requestIsCurrent\(\)/);
  assert.match(helper, /__dastyarStudentsFetchPromises\[requestScope\]/);
  assert.match(reload, /allowedTeacherStudentClasses/);
  assert.match(reload, /teacherScope\).*localOnly=localOnly\.filter/);
});

test('teacher hydration accepts an authoritative empty server response', () => {
  assert.match(helper, /Array\.isArray\(r\.data\)/);
  assert.doesNotMatch(helper, /Array\.isArray\(r\.data\)&&r\.data\.length/);
});
