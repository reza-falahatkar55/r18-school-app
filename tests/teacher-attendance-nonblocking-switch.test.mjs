import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const html = fs.readFileSync('index.html', 'utf8');
const helperStart = html.indexOf('function r18AttendanceLoadIsCurrent(');
const loadStart = html.indexOf('async function loadAttendance(skipServerReload){');
const loadEnd = html.indexOf('\nfunction setAtt(', loadStart);
assert.ok(helperStart >= 0 && loadStart > helperStart && loadEnd > loadStart);
const source = html.slice(helperStart, loadStart) + html.slice(loadStart, loadEnd) +
  '\nthis.runLoadAttendance=loadAttendance;';

test('teacher class switch renders cached roster immediately while class Delta is pending', async () => {
  let selectedClass = 'class-a';
  const pending = Object.create(null);
  const renders = [];
  const user = { id: 'teacher-1', account_id: 'account-1', username: 'teacher', role: 'teacher', class_ids: ['class-a','class-b'] };
  const context = {
    window: { __r18AuthContextGeneration: 7, __r18AttendanceActiveContext: null, isOffline: false },
    user,
    __r18AttendanceLoadSequence: 0,
    attState: {},
    cache: {
      students: [
        { id: 'student-a', class_id: 'class-a' },
        { id: 'student-b', class_id: 'class-b' }
      ],
      attendance: [
        { id: 'att-a', student_id: 'student-a', class_id: 'class-a', date: '1405/09/28', status: 'present' },
        { id: 'att-b', student_id: 'student-b', class_id: 'class-b', date: '1405/09/28', status: 'absent' }
      ]
    },
    navigator: { onLine: true },
    document: {
      getElementById(id) {
        if (id === 'at-class') return { get value() { return selectedClass; } };
        if (id === 'at-date') return { value: '1405/09/28' };
        if (id === 'alist') return { innerHTML: '' };
        return null;
      },
      querySelector() { return { id: 'page-attendance' }; }
    },
    currentSchoolTenantId() { return '11111111-1111-4111-8111-111111111111'; },
    today() { return '1405/09/28'; },
    sortStudentsByLastName(rows) { return rows.slice(); },
    applyStudentPhotosFromLocal() {},
    loadAttendanceUI() {
      renders.push({ classId: selectedClass, state: { ...context.attState } });
    },
    r18EnsureTeacherClassHydrated(classId) {
      return new Promise(resolve => { pending[classId] = resolve; });
    },
    console,
    toast() {},
    escHtml(value) { return String(value); }
  };
  vm.createContext(context);
  vm.runInContext(source, context);

  await context.runLoadAttendance();
  assert.equal(renders.length, 1, 'cached class A must render before its network promise settles');
  assert.equal(renders[0].classId, 'class-a');
  assert.equal(renders[0].state['student-a'], 'present');
  assert.equal(typeof pending['class-a'], 'function');

  selectedClass = 'class-b';
  await context.runLoadAttendance();
  assert.equal(renders.length, 2, 'cached class B must render immediately too');
  assert.equal(renders[1].classId, 'class-b');
  assert.equal(renders[1].state['student-b'], 'unexcused');

  pending['class-a'](true);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(renders.length, 2, 'late class A response must not repaint class B');

  pending['class-b'](true);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(renders.length, 3, 'current class B may repaint after its own refresh');
  assert.equal(renders[2].classId, 'class-b');
});

test('teacher attendance performs class baseline/Delta in the background without a full attendance REST refresh', () => {
  const teacherLoad = html.slice(loadStart, loadEnd);
  assert.ok(teacherLoad.includes('renderAttendanceFromCache();'));
  assert.ok(teacherLoad.includes('Promise.resolve(teacherClassSync)'));
  const teacherStart = teacherLoad.indexOf("if(!skipServerReload&&loadUserRole==='teacher'");
  const teacherEnd = teacherLoad.indexOf("if(!skipServerReload){", teacherStart);
  const teacherPath = teacherLoad.slice(teacherStart, teacherEnd);
  assert.ok(teacherStart >= 0 && teacherEnd > teacherStart);
  assert.match(teacherPath, /r18EnsureTeacherClassHydrated\(classId\)/);
  assert.doesNotMatch(teacherPath, /refreshManagerAttendanceFromServer|await|reloadDastyarTables/);
  const hydrateStart = html.indexOf('async function r18EnsureTeacherClassHydrated(classId)');
  const hydrateEnd = html.indexOf('window.__r18EnsureLocalFirstTablesForClasses', hydrateStart);
  const hydrate = html.slice(hydrateStart, hydrateEnd);
  assert.match(hydrate, /r18TeacherClassBaseline\(classId,context\)/);
  assert.match(hydrate, /r18SyncTeacherClassDelta\(classId\)/);
});
