import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const html = fs.readFileSync('index.html', 'utf8');

test('manager attendance refresh never waits for global Delta before the scoped class/date refresh', () => {
  const todayStart = html.indexOf("window.refreshTodayAttendanceFromServer=async function()");
  const todayEnd = html.indexOf("if(typeof window.refreshDastyarActiveSection", todayStart);
  assert.ok(todayStart >= 0 && todayEnd > todayStart);
  const today = html.slice(todayStart, todayEnd);
  const managerStart = today.indexOf("if(user&&(user.role==='admin'||user.role==='manager'))");
  const managerEnd = today.indexOf("\n }", managerStart);
  assert.ok(managerStart >= 0 && managerEnd > managerStart);
  const managerPath = today.slice(managerStart, managerEnd);
  assert.match(managerPath, /return refreshManagerAttendanceFromServer\(\)/);
  assert.doesNotMatch(managerPath, /await syncDelta\(\)/);

  const activeStart = html.indexOf("window.refreshDastyarActiveSection=async function()");
  const activeEnd = html.indexOf("if(typeof window.refreshDastyarAfterReconnect", activeStart);
  assert.ok(activeStart >= 0 && activeEnd > activeStart);
  const active = html.slice(activeStart, activeEnd);
  const attendance = active.indexOf("if(attendanceRequested)return refreshManagerAttendanceFromServer()");
  const delta = active.indexOf("if(window.__dastyarDeltaSyncReady)await syncDelta()");
  assert.ok(attendance >= 0 && delta > attendance,
    'attendance navigation must return before global Delta starts');
  assert.match(active, /requested\.indexOf\('sa_attendance_all'\)/);
  const refreshStart = html.indexOf('async function refreshManagerAttendanceFromServer(');
  const refreshEnd = html.indexOf('(function setupDashboardLiveRefresh()', refreshStart);
  const refresh = html.slice(refreshStart, refreshEnd);
  assert.match(refresh, /'teacher'/);
  assert.match(refresh, /teacherClasses\.some/);
  const loadStart = html.indexOf('async function loadAttendance(skipServerReload)');
  const loadEnd = html.indexOf('function setAtt(', loadStart);
  const load = html.slice(loadStart, loadEnd);
  assert.match(load, /loadUserRole==='teacher'/);
  assert.match(load, /r18EnsureTeacherClassHydrated\(classId\)/);
  assert.match(load, /Promise\.resolve\(teacherClassSync\)/);
  const teacherStart = load.indexOf("if(!skipServerReload&&loadUserRole==='teacher'");
  const teacherEnd = load.indexOf("if(!skipServerReload){", teacherStart);
  assert.ok(teacherStart >= 0 && teacherEnd > teacherStart);
  assert.doesNotMatch(load.slice(teacherStart, teacherEnd), /refreshManagerAttendanceFromServer/);
});

test('one attendance status tap replaces only the selected student row', () => {
  const start = html.indexOf('function setAtt(id,st){');
  const end = html.indexOf('\nfunction markAllPresent()', start);
  assert.ok(start >= 0 && end > start, 'setAtt must exist');
  const source = html.slice(start, end);

  const students = [
    { id: 'student-a', class_id: 'class-a', first_name: 'A' },
    { id: 'student-b', class_id: 'class-a', first_name: 'B' },
    { id: 'student-other', class_id: 'class-b', first_name: 'Other' }
  ];
  const cards = students.map(student => ({
    id: student.id,
    value: 'old:' + student.id,
    getAttribute(name) { return name === 'data-att-student-id' ? this.id : null; },
    set outerHTML(value) { this.value = value; }
  }));
  let fullRenders = 0;
  const context = {
    document: {
      getElementById(id) {
        if (id === 'at-class') return { value: 'class-a' };
        if (id === 'alist') return { querySelectorAll() { return cards; } };
        return null;
      }
    },
    cache: { students },
    attState: {},
    attendanceStudentCard(student, status) { return 'updated:' + student.id + ':' + status; },
    loadAttendanceUI() { fullRenders++; }
  };
  vm.createContext(context);
  vm.runInContext(source + '\nthis.runSetAtt=setAtt;', context);
  context.runSetAtt('student-a', 'present');

  assert.equal(cards[0].value, 'updated:student-a:present');
  assert.equal(cards[1].value, 'old:student-b');
  assert.equal(cards[2].value, 'old:student-other');
  assert.equal(context.attState['student-a'], 'present');
  assert.equal(fullRenders, 0, 'normal status taps must not rebuild the full roster');
});

test('student photo map is parsed once and only the selected class is hydrated', () => {
  const start = html.indexOf('var __r18StudentPhotoMapLoaded=false;');
  const end = html.indexOf('var studentPhotoSessionToken=', start);
  assert.ok(start >= 0 && end > start, 'memoized photo helpers must exist');
  const source = html.slice(start, end);

  const photoMap = {
    'student-a': 'data:image/jpeg;base64,AAA',
    'student-b': 'data:image/jpeg;base64,BBB'
  };
  let reads = 0;
  const students = [
    { id: 'student-a', class_id: 'class-a' },
    { id: 'student-b', class_id: 'class-b' }
  ];
  const context = {
    window: { addEventListener() {} },
    localStorage: { getItem() { reads++; return JSON.stringify(photoMap); } },
    cache: { students },
    console
  };
  vm.createContext(context);
  vm.runInContext(source + '\nthis.runApply=applyStudentPhotosFromLocal;this.runLoad=loadStudentPhotosMap;', context);
  context.runApply('class-a');
  context.runApply('class-a');
  assert.equal(students[0].photo, photoMap['student-a']);
  assert.equal(students[1].photo, undefined, 'another class must not be hydrated by the selected-class render');
  assert.equal(reads, 1, 'repeated renders must reuse the parsed local photo map');
});

test('attendance cards carry a stable student key and roster rendering is class-scoped', () => {
  const cardStart = html.indexOf('function attendanceStudentCard(s,st)');
  const cardEnd = html.indexOf('\nfunction refreshAttendanceDashboardNow', cardStart);
  const card = html.slice(cardStart, cardEnd);
  assert.match(card, /data-att-student-id=/);

  const renderStart = html.indexOf('function loadAttendanceUI(){');
  const renderEnd = html.indexOf('\nfunction attendanceAwaitWithTimeout', renderStart);
  const render = html.slice(renderStart, renderEnd);
  assert.match(render, /applyStudentPhotosFromLocal\(classId,students\)/);
  assert.doesNotMatch(render, /2684c2a9-4404-4850-bcee-0fa33a1d7225|c1الف/,
    'attendance rendering must not contain a one-school exception');
});

test('attendance class refresh defers full snapshot persistence until browser idle', () => {
  const helperStart = html.indexOf('function scheduleR18AttendanceSnapshotPersistence(){');
  const helperEnd = html.indexOf('var __dastyarManagerAttendanceRefreshPromises=', helperStart);
  assert.ok(helperStart >= 0 && helperEnd > helperStart, 'deferred snapshot persistence helper must exist');
  const helper = html.slice(helperStart, helperEnd);
  assert.match(helper, /requestIdleCallback\(persist,\{timeout:1800\}\)/);
  assert.match(helper, /offlineStore\.saveSnapshot\(payload\)/);
  assert.doesNotMatch(helper, /JSON\.stringify|JSON\.parse|localStorage\.setItem/,
    'the idle-path persistence must not serialize the entire school snapshot synchronously');
  assert.match(helper, /persistLocalSchoolCache\(\)/, 'retain a fallback if IndexedDB persistence fails');
  const refreshStart = html.indexOf('async function refreshManagerAttendanceFromServer(');
  const refreshEnd = html.indexOf('(function setupDashboardLiveRefresh()', refreshStart);
  const refresh = html.slice(refreshStart, refreshEnd);
  assert.match(refresh, /if\(changed\)\{try\{scheduleR18AttendanceSnapshotPersistence\(\);\}catch\(e\)\{\}\}/);
  assert.doesNotMatch(refresh, /if\(changed\)\{try\{persistLocalSchoolCache\(\);/,
    'class/date refresh must not synchronously serialize the full school cache');
});
