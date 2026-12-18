import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const html = fs.readFileSync('index.html', 'utf8');

test('teacher cache is not destructively filtered in place', () => {
  assert.doesNotMatch(html, /function scopeR18TeacherCacheForActiveUser\s*\(/);
  assert.doesNotMatch(html, /scopeR18TeacherCacheForActiveUser\s*\(/);
  assert.match(html, /function mergeLocalSchoolCacheIntoMemory\s*\(/);
});
