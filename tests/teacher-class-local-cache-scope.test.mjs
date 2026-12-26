import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import fs from 'node:fs';

const html = fs.readFileSync('index.html', 'utf8');

test('teacher local cache is restricted to assigned classes and dependent students', () => {
  const start = html.indexOf('function r18TeacherAllowedClassIdSet');
  const end = html.indexOf('async function fetchAllAttendanceRows', start);
  assert.ok(start >= 0 && end > start, 'teacher cache scope helper must exist');
  const helper = html.slice(start, end);
  const teacher = { id: 'teacher-1', username: 'teacher.one', role: 'teacher', class_ids: ['class-a'] };
  const sandbox = {
    user: teacher,
    window: { user: teacher },
    cache: {
      users: [teacher, { id: 'teacher-2', username: 'teacher.two', role: 'teacher' }, { id: 'admin-1', username: 'admin', role: 'admin' }],
      classes: [{ id: 'class-a' }, { id: 'class-b' }],
      students: [{ id: 'student-a', class_id: 'class-a' }, { id: 'student-b', class_id: 'class-b' }],
      attendance: [{ id: 'att-a', class_id: 'class-a', student_id: 'student-a' }, { id: 'att-b', class_id: 'class-b', student_id: 'student-b' }],
      activities: [{ id: 'act-a', class_id: 'class-a' }, { id: 'act-b', class_id: 'class-b' }],
      scores: [{ id: 'score-a', student_id: 'student-a' }, { id: 'score-b', student_id: 'student-b' }],
      competencies: [{ id: 'comp-a', student_id: 'student-a' }, { id: 'comp-b', student_id: 'student-b' }],
      documents: [{ id: 'doc-a', class_id: 'class-a' }, { id: 'doc-b', class_id: 'class-b' }, { id: 'doc-global', class_id: null }],
      customStudentSpecs: { 'student-a': ['a'], 'student-b': ['b'] }
    }
  };
  vm.runInNewContext(helper + '\nr18FilterTeacherCacheToAssignedClasses();', sandbox);
  assert.deepEqual(Array.from(sandbox.cache.classes, row => row.id), ['class-a']);
  assert.deepEqual(Array.from(sandbox.cache.students, row => row.id), ['student-a']);
  assert.deepEqual(Array.from(sandbox.cache.attendance, row => row.id), ['att-a']);
  assert.deepEqual(Array.from(sandbox.cache.activities, row => row.id), ['act-a']);
  assert.deepEqual(Array.from(sandbox.cache.scores, row => row.id), ['score-a']);
  assert.deepEqual(Array.from(sandbox.cache.competencies, row => row.id), ['comp-a']);
  assert.deepEqual(Array.from(sandbox.cache.documents, row => row.id), ['doc-a']);
  assert.deepEqual(Object.keys(sandbox.cache.customStudentSpecs), ['student-a']);
  assert.deepEqual(Array.from(sandbox.cache.users, row => row.username), ['teacher.one']);
});

test('an explicitly empty teacher class assignment fails closed', () => {
  const start = html.indexOf('function r18TeacherAllowedClassIdSet');
  const end = html.indexOf('async function fetchAllAttendanceRows', start);
  const helper = html.slice(start, end);
  const teacher = { id: 'teacher-empty', username: 'teacher.empty', role: 'teacher', class_ids: [] };
  const sandbox = { user: teacher, window: { user: teacher }, cache: {
    users: [teacher], classes: [{id:'class-a'}], students: [{id:'student-a',class_id:'class-a'}],
    attendance: [{id:'att-a',class_id:'class-a',student_id:'student-a'}]
  }, myClasses: () => [{id:'class-a'}] };
  vm.runInNewContext(helper + '\nr18FilterTeacherCacheToAssignedClasses();', sandbox);
  assert.equal(sandbox.cache.classes.length, 0);
  assert.equal(sandbox.cache.students.length, 0);
  assert.equal(sandbox.cache.attendance.length, 0);
});

test('manager cache is not narrowed by the teacher-only filter', () => {
  const start = html.indexOf('function r18TeacherAllowedClassIdSet');
  const end = html.indexOf('async function fetchAllAttendanceRows', start);
  const helper = html.slice(start, end);
  const admin = { id: 'admin-1', username: 'admin', role: 'admin', class_ids: [] };
  const sandbox = { user: admin, window: { user: admin }, cache: { classes: [{id:'a'},{id:'b'}], students: [{id:'s1',class_id:'a'},{id:'s2',class_id:'b'}] } };
  vm.runInNewContext(helper + '\nr18FilterTeacherCacheToAssignedClasses();', sandbox);
  assert.equal(sandbox.cache.classes.length, 2);
  assert.equal(sandbox.cache.students.length, 2);
});

test('offline attendance fallback and Delta/local-merge paths enforce teacher class scope', () => {
  const attendanceStart = html.indexOf('async function fetchAllAttendanceRows(classIds)');
  const attendanceEnd = html.indexOf('function persistLocalSchoolCache', attendanceStart);
  assert.ok(attendanceStart >= 0 && attendanceEnd > attendanceStart);
  assert.match(html.slice(attendanceStart, attendanceEnd), /allowedTeacherAttendanceClasses/);
  const applyStart = html.indexOf('async function applyDeltaPage(events,includeTableScoped,context)');
  const applyEnd = html.indexOf('var deltaUiTimer', applyStart);
  assert.ok(applyStart >= 0 && applyEnd > applyStart);
  assert.match(html.slice(applyStart, applyEnd), /r18FilterTeacherCacheToAssignedClasses\(\)/);
  const reloadStart = html.indexOf('async function reloadAll(){');
  const reloadEnd = html.indexOf('function fillTeacherSelect', reloadStart);
  assert.match(html.slice(reloadStart, reloadEnd), /if\(teacherScope\)r18FilterTeacherCacheToAssignedClasses\(\)/);
  const localFirstStart = html.indexOf('if(typeof originalReload===\'function\')window.reloadAll=async function(){');
  const localFirstEnd = html.indexOf('function r18WrapLazyLoader', localFirstStart);
  assert.ok(localFirstStart >= 0 && localFirstEnd > localFirstStart);
  assert.match(html.slice(localFirstStart, localFirstEnd), /var hasLocal=await loadLocalSnapshot\(\);\s*if\(user&&user.role==='teacher'\)r18FilterTeacherCacheToAssignedClasses\(\)/);
  assert.match(html.slice(localFirstStart, localFirstEnd), /if\(!navigator\.onLine\|\|window\.isOffline\)\{\s*await loadLocalSnapshot\(\);\s*if\(user&&user\.role==='teacher'\)r18FilterTeacherCacheToAssignedClasses\(\)/);
});
