import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const html = fs.readFileSync('index.html', 'utf8');

test('returning teacher attendance uses the class IndexedDB snapshot and class Delta, not a full attendance REST read', () => {
  const start = html.indexOf('async function loadAttendance(skipServerReload)');
  const end = html.indexOf('\nfunction setAtt(', start);
  assert.ok(start >= 0 && end > start, 'attendance loader must exist');
  const loader = html.slice(start, end);

  const teacherStart = loader.indexOf("if(!skipServerReload&&loadUserRole==='teacher'");
  const teacherEnd = loader.indexOf('\n    }', teacherStart) + 6;
  assert.ok(teacherStart >= 0 && teacherEnd > teacherStart, 'teacher Local-First path must exist');
  const teacherPath = loader.slice(teacherStart, teacherEnd);

  assert.ok(teacherPath.indexOf('renderAttendanceFromCache()') < teacherPath.indexOf('r18EnsureTeacherClassHydrated(classId)'),
    'teacher attendance must render the local class snapshot before starting network synchronization');
  assert.match(teacherPath, /r18EnsureTeacherClassHydrated\(classId\)/,
    'first visit must baseline the class and returning visits must use its class Delta');
  assert.doesNotMatch(teacherPath, /refreshManagerAttendanceFromServer/,
    'teacher attendance must not request the full class/date attendance slice on every page visit');
  assert.match(teacherPath, /r18AttendanceLoadIsCurrent\(/,
    'late sync responses must still be rejected after class, date, user, or session changes');
  assert.match(teacherPath, /فهرست محلی حفظ شد/,
    'failed Delta must leave the local attendance list available');
});

test('teacher class hydration performs a baseline only when the class snapshot is missing and otherwise uses per-class Delta', () => {
  const start = html.indexOf('async function r18EnsureTeacherClassHydrated(classId)');
  const end = html.indexOf('\nwindow.__r18EnsureLocalFirstTablesForClasses', start);
  assert.ok(start >= 0 && end > start, 'teacher class hydration helper must exist');
  const body = html.slice(start, end);
  assert.match(body, /r18LoadTeacherClassSnapshot\(classId,context\)/);
  assert.match(body, /r18TeacherClassBaseline\(classId,context\)/);
  assert.match(body, /r18SyncTeacherClassDelta\(classId\)/);
});
