import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const html = fs.readFileSync('index.html', 'utf8');

test('leaving the attendance page closes and invalidates the active class context', () => {
  const closeStart = html.indexOf('function closeR18AttendanceClassContext(nextPage){');
  const closeEnd = html.indexOf('\nfunction go(p){', closeStart);
  assert.ok(closeStart >= 0 && closeEnd > closeStart);
  const close = html.slice(closeStart, closeEnd);
  assert.match(close, /__r18AttendanceLoadSequence\+\+/);
  assert.match(close, /window\.__r18AttendanceActiveContext=null/);
  assert.match(close, /attState=\{\}/);
  assert.match(close, /getElementById\('alist'\).*replaceChildren/);
  const goStart = html.indexOf('function go(p){', closeEnd);
  const goEnd = html.indexOf('\nvar __dastyarLiveSyncTimer', goStart);
  assert.ok(goStart >= 0 && goEnd > goStart);
  assert.match(html.slice(goStart, goEnd), /closeR18AttendanceClassContext\(p\)/);
});

test('each attendance class/date owns a fresh render context and stale loads cannot render', () => {
  const start = html.indexOf('async function loadAttendance(skipServerReload){');
  const end = html.indexOf('\nfunction setAtt(', start);
  assert.ok(start >= 0 && end > start);
  const load = html.slice(start, end);
  assert.match(load, /var activeContext=\[loadTenantId,loadUserKey,loadUserRole,classId,date\]\.join\('\|'\)/);
  assert.match(load, /window\.__r18AttendanceActiveContext!==activeContext/);
  assert.match(load, /attState=\{\}/);
  assert.match(load, /const loadAuthGeneration=Number\(window\.__r18AuthContextGeneration\|\|0\)/);
  assert.match(load, /r18AttendanceLoadIsCurrent\(loadSequence,loadTenantId,classId,date,loadAuthGeneration,loadUser\)/);
});

test('teacher attendance class changes never fall back to a full-school reload', () => {
  const start = html.indexOf('async function loadAttendance(skipServerReload){');
  const end = html.indexOf('\nfunction setAtt(', start);
  const load = html.slice(start, end);
  const teacherStart=load.indexOf("if(!skipServerReload&&loadUserRole==='teacher'");
  const teacherEnd=load.indexOf("if(!skipServerReload){",teacherStart);
  assert.ok(teacherStart>=0&&teacherEnd>teacherStart);
  const teacherPath=load.slice(teacherStart,teacherEnd);
  assert.match(teacherPath,/renderAttendanceFromCache\(\)/);
  assert.match(teacherPath,/r18EnsureTeacherClassHydrated\(classId\)/);
  assert.match(teacherPath,/Promise\.resolve\(teacherClassSync\)/);
  assert.doesNotMatch(teacherPath,/refreshManagerAttendanceFromServer/);
  assert.doesNotMatch(teacherPath,/await|reloadDastyarTables/);
});

test('attendance server refresh compares and replaces only the selected class/date slice', () => {
  const start = html.indexOf('async function refreshManagerAttendanceFromServer(');
  const end = html.indexOf('(function setupDashboardLiveRefresh()', start);
  assert.ok(start >= 0 && end > start);
  const refresh = html.slice(start, end);
  assert.match(refresh, /refreshContextIsCurrent/);
  assert.match(refresh, /refreshAuthGeneration/);
  assert.match(refresh, /var preserved=\[\],previousScope=\[\]/);
  assert.match(refresh, /var scopedById=new Map\(\)/);
  assert.match(refresh, /sameAttendanceRows\(previousScope,nextScope\)/);
  assert.doesNotMatch(refresh, /sameAttendanceRows\(previous,next\)/);
});

test('a late attendance response cannot commit after switching class or leaving attendance', () => {
  const start = html.indexOf('async function refreshManagerAttendanceFromServer(');
  const end = html.indexOf('(function setupDashboardLiveRefresh()', start);
  assert.ok(start >= 0 && end > start);
  const refresh = html.slice(start, end);
  assert.match(refresh, /var refreshCallerContextIsCurrent=function\(\)/);
  const callerGuard = refresh.slice(refresh.indexOf('var refreshCallerContextIsCurrent=function(){'), refresh.indexOf('};', refresh.indexOf('var refreshCallerContextIsCurrent=function(){')) + 2);
  assert.match(callerGuard, /if\(!refreshContextIsCurrent\(\)\)return false;/);
  assert.doesNotMatch(callerGuard, /if\(!refreshCallerContextIsCurrent\(\)\)return false;/);
  assert.match(refresh, /activePage\.id\|\|''\)===?'page-attendance'/);
  assert.match(refresh, /at-class/);
  assert.match(refresh, /at-date/);
  assert.match(refresh, /if\(!refreshCallerContextIsCurrent\(\)\)return false;[\s\S]*?cache\.attendance=next/);
  assert.match(refresh, /if\(!refreshCallerContextIsCurrent\(\)\)return false;[\s\S]*?scheduleR18AttendanceSnapshotPersistence/);
});


test('navigation guard is always released when a page renderer throws', () => {
  const goStart = html.indexOf('function go(p){');
  const goEnd = html.indexOf('var __dastyarLiveSyncTimer', goStart);
  assert.ok(goStart >= 0 && goEnd > goStart);
  const go = html.slice(goStart, goEnd);
  const guardStart = go.indexOf('window.__dastyarFastNavigation=true;');
  const catchStart = go.indexOf('catch(navigationError)', guardStart);
  const finallyStart = go.indexOf('finally{', catchStart);
  const guardEnd = go.indexOf('window.__dastyarFastNavigation=false;', finallyStart);
  assert.ok(guardStart >= 0 && catchStart > guardStart && finallyStart > catchStart && guardEnd > finallyStart);
  const guarded = go.slice(guardStart, guardEnd + 'window.__dastyarFastNavigation=false;'.length);
  assert.ok(guarded.indexOf('try{') > guardStart - guardStart);
  assert.ok(guarded.includes('catch(navigationError)'));
  assert.ok(guarded.includes('finally{'));
  assert.ok(guarded.includes('window.__dastyarFastNavigation=false;'));
  assert.ok(guarded.includes('renderTeacherNotices()'));
  assert.ok(guarded.includes('renderTeacherTodaySchedule()'));
});

test('today attendance refresh is isolated by authenticated account and rejects stale responses', () => {
  const start = html.indexOf('async function refreshTodayAttendanceFromServer(){');
  const end = html.indexOf('// به‌روزرسانی هدفمند حضور و غیاب مدیر', start);
  assert.ok(start >= 0 && end > start);
  const refresh = html.slice(start, end);
  assert.ok(html.includes('var __dastyarTodayAttendanceRefreshPromises=Object.create(null);'));
  assert.ok(refresh.includes('refreshAuthGeneration=Number(window.__r18AuthContextGeneration||0)'));
  assert.ok(refresh.includes('refreshTenantId=String(currentSchoolTenantId()||\'\')'));
  assert.ok(refresh.includes('refreshAccountKey'));
  assert.ok(refresh.includes('__dastyarTodayAttendanceRefreshPromises[refreshKey]'));
  assert.ok(refresh.includes('if(!refreshContextIsCurrent())return false;'));
  assert.ok(refresh.includes('cache.attendance=nextAttendance'));
  assert.ok(refresh.includes('refreshDash()'));
  assert.ok(refresh.includes('delete __dastyarTodayAttendanceRefreshPromises[refreshKey]'));
  assert.ok(!refresh.includes('__dastyarTodayAttendanceRefreshPromise=null'));
});


test('a late dashboard attendance response from teacher A cannot overwrite teacher B cache', async () => {
  const start = html.indexOf('var __dastyarTodayAttendanceRefreshPromises=Object.create(null);');
  const end = html.indexOf('// به‌روزرسانی هدفمند حضور و غیاب مدیر', start);
  assert.ok(start >= 0 && end > start);
  const source = html.slice(start, end);
  const teacherA = { id: 'teacher-a', account_id: 'account-a', username: 'teacher-a', role: 'teacher', class_ids: ['class-a'] };
  const teacherB = { id: 'teacher-b', account_id: 'account-b', username: 'teacher-b', role: 'teacher', class_ids: ['class-b'] };
  const pending = [];
  let dashboardRefreshes = 0;
  const context = {
    window: { __r18AuthContextGeneration: 1, isOffline: false },
    navigator: { onLine: true },
    user: teacherA,
    SB_URL: 'https://example.supabase.co/',
    SB_KEY: 'public-key',
    cache: { attendance: [{ id: 'older', date: '1405/09/25', class_id: 'class-a' }] },
    currentSchoolTenantId() { return 'tenant-a'; },
    today() { return '1405/09/26'; },
    myClasses() { return context.user === teacherA ? [{ id: 'class-a' }] : [{ id: 'class-b' }]; },
    async schoolRestHeaders() { return { Authorization: 'Bearer test' }; },
    fetch(url) { return new Promise(resolve => pending.push({ url, resolve })); },
    localStorage: { getItem() { return '[]'; } },
    refreshDash() { dashboardRefreshes++; },
    renderAbsentDashList() {},
    renderAttendanceClassList() {},
    console
  };
  vm.createContext(context);
  vm.runInContext(source + '\nthis.runRefresh=refreshTodayAttendanceFromServer;', context);
  const requestA = context.runRefresh();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(pending.length, 1, 'teacher A should start its own request');
  assert.match(pending[0].url, /class-a/);

  context.user = teacherB;
  context.window.__r18AuthContextGeneration = 2;
  const requestB = context.runRefresh();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(pending.length, 2, 'teacher B must not reuse teacher A in-flight promise');
  assert.match(pending[1].url, /class-b/);

  pending[1].resolve({
    ok: true,
    async text() { return JSON.stringify([{ id: 'attendance-b', class_id: 'class-b', date: '1405/09/26', status: 'present' }]); }
  });
  assert.equal(await requestB, true);
  assert.ok(context.cache.attendance.some(row => row.id === 'attendance-b'));
  assert.equal(dashboardRefreshes, 1);

  pending[0].resolve({
    ok: true,
    async text() { return JSON.stringify([{ id: 'attendance-a', class_id: 'class-a', date: '1405/09/26', status: 'late' }]); }
  });
  assert.equal(await requestA, false, 'teacher A response must be discarded after account switch');
  assert.ok(!context.cache.attendance.some(row => row.id === 'attendance-a'));
  assert.ok(context.cache.attendance.some(row => row.id === 'attendance-b'));
  assert.equal(dashboardRefreshes, 1, 'stale teacher A response must not redraw teacher B dashboard');
});


test('teacher-scoped reload never treats another teacher class roster as deleted students', () => {
  const start = html.indexOf('async function reloadAll(){');
  const end = html.indexOf('function setRole(', start);
  assert.ok(start >= 0 && end > start);
  const reload = html.slice(start, end);
  const guard = reload.indexOf('if(!teacherScope){');
  const oldIds = reload.indexOf('var oldStudentIds=new Set((previous.students||[])');
  const tombstone = reload.indexOf("localStorage.setItem('dastyar_deleted_student_ids_v1'");
  assert.ok(guard >= 0 && oldIds > guard && tombstone > oldIds,
    'global deletion tombstones must only be calculated for a full-school roster');
  assert.match(reload.slice(guard, reload.indexOf('try{\n      let localOnly', guard)),
    /if\(!teacherScope\)[\s\S]*?oldStudentIds[\s\S]*?serverStudentIds[\s\S]*?dastyar_deleted_student_ids_v1/);
});
