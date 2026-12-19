import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const html = fs.readFileSync('index.html', 'utf8');
const sw = fs.readFileSync('sw.js', 'utf8');
const metadata = JSON.parse(fs.readFileSync('version.json', 'utf8'));

test('local diagnostic recorder is installed and records runtime failures', () => {
  const start = html.indexOf('<script id="r18-local-freeze-diagnostic-v1">');
  const end = html.indexOf('</script>', start);
  assert.ok(start >= 0 && end > start);
  const source = html.slice(start, end);
  assert.match(source, /addEventListener\('error'/);
  assert.match(source, /addEventListener\('unhandledrejection'/);
  assert.match(source, /PerformanceObserver/);
  assert.match(source, /long_task/);
  assert.match(source, /main_thread_gap/);
  assert.match(source, /navigation_guard_stuck/);
  assert.match(source, /__r18AttendanceLoadSequence/);
  assert.match(source, /document.querySelector\('.page\.on/);
  assert.match(source, /getElementById\('at-class'\)/);
  assert.match(source, /r18-local-diagnostic-download/);
});

test('diagnostic report is local-only, bounded, and redacts credentials', () => {
  const start = html.indexOf('<script id="r18-local-freeze-diagnostic-v1">');
  const end = html.indexOf('</script>', start);
  const source = html.slice(start, end);
  assert.match(source, /localStorage\.setItem\(STORAGE_KEY/);
  assert.match(source, /MAX_EVENTS=250/);
  assert.match(source, /redacted-jwt/);
  assert.match(source, /password\|passwd\|authorization/);
  assert.match(source, /Blob\(\[JSON\.stringify\(report/);
  assert.doesNotMatch(source, /\bfetch\s*\(|sendBeacon|XMLHttpRequest/);
});

test('diagnostic release metadata and service-worker shell cache are synchronized', () => {
  assert.equal(metadata.version, '2026.12.19.104.22');
  assert.equal(metadata.build, '20261219-login-attempt-epoch-guard-v1');
  assert.ok(html.includes('release-version: 2026.12.19.104.22'));
  assert.ok(html.includes('release-build: 20261219-login-attempt-epoch-guard-v1'));
  assert.match(sw, /var CACHE = CACHE_PREFIX \+ 'v107';/);
});

test('dashboard bulk expansion is frame-batched and diagnostic download clicks do not bubble', () => {
  assert.match(html, /requestAnimationFrame\(applyQuickGroupBatch\)/);
  assert.match(html, /cursor\+3/);
  assert.match(html, /button\.addEventListener\('click',function\(event\)\{if\(event\)\{event\.preventDefault\(\);event\.stopPropagation\(\);\}download\(\);\}\)/);
});

test('dashboard and attendance function profiling records slow synchronous work locally', () => {
  assert.ok(html.includes('window.__r18RecordLocalDiagnosticEvent=record'));
  const start = html.indexOf('<script id="r18-local-function-profiling-v1">');
  const end = html.indexOf('</script>', start);
  assert.ok(start >= 0 && end > start);
  const source = html.slice(start, end);
  for (const name of ['refreshDash','renderSmartReminders','renderTeacherTodaySchedule','loadWeeklySchedules','loadAttendance','reloadAll','go']) {
    assert.ok(source.includes("'" + name + "'"), 'profiling must include ' + name);
  }
  assert.ok(source.includes('syncMs:Math.round(syncMs)'));
  assert.ok(source.includes("record('profiled_call'"));
  assert.ok(!source.includes('fetch(') && !source.includes('sendBeacon') && !source.includes('XMLHttpRequest'));
});

test('Pages artifact name is unique per workflow run attempt', () => {
  const workflow = fs.readFileSync('.github/workflows/pages.yml', 'utf8');
  assert.ok(workflow.includes('name: github-pages-') && workflow.includes('github.run_id') && workflow.includes('github.run_attempt'));
  assert.ok(workflow.includes('artifact_name: github-pages-') && workflow.includes('github.run_id') && workflow.includes('github.run_attempt'));
});

test('standalone diagnostic exporter reads local reports without loading the app or using network', () => {
  const exporter = fs.readFileSync('diagnostic-export.html', 'utf8');
  assert.match(exporter, /__r18_local_diagnostic_v1__/);
  assert.match(exporter, /localStorage\.getItem/);
  assert.match(exporter, /r18-diagnostics-all-schools-/);
  assert.match(exporter, /networkUpload:false/);
  assert.doesNotMatch(exporter, /\bfetch\s*\(|sendBeacon|XMLHttpRequest/);
});

test('teacher login does not merge the same school snapshot twice', () => {
  const loginStart = html.indexOf('async function doLogin(loginAttemptId){');
  const loginEnd = html.indexOf('function renderTeacherAdminList(){', loginStart);
  assert.ok(loginStart >= 0 && loginEnd > loginStart);
  const login = html.slice(loginStart, loginEnd);
  assert.match(login, /await reloadAll\(\)/);
  assert.doesNotMatch(login, /mergeLocalSchoolCacheIntoMemory\(\)/);
  const reloadStart = html.indexOf('async function reloadAll(){');
  const reloadEnd = html.indexOf('function setRole(', reloadStart);
  const reload = html.slice(reloadStart, reloadEnd);
  assert.equal((reload.match(/mergeLocalSchoolCacheIntoMemory\(\)/g)||[]).length, 1);
});

test('dashboard navigation does not invoke teacher-notice rendering twice', () => {
  const goStart = html.indexOf('function go(p){');
  const goEnd = html.indexOf('var __dastyarLiveSyncTimer', goStart);
  assert.ok(goStart >= 0 && goEnd > goStart);
  const coreGo = html.slice(goStart, goEnd);
  assert.match(coreGo, /if\(p==='dashboard'\)[\s\S]*?renderTeacherNotices\(\)/);
  assert.match(coreGo, /loadTeacherBirthdayReminders\(\)/);
  const legacyHookStart = html.indexOf('// Hook dashboard to show notices');
  const legacyHookEnd = html.indexOf('// On login dashboard', legacyHookStart);
  assert.ok(legacyHookStart >= 0 && legacyHookEnd > legacyHookStart);
  assert.doesNotMatch(html.slice(legacyHookStart, legacyHookEnd), /renderTeacherNotices\(\)/);
});

test('reloadAll renders birthday reminders once after cache hydration', () => {
  const start = html.indexOf('async function reloadAll(){');
  const end = html.indexOf('function setRole(', start);
  assert.ok(start >= 0 && end > start);
  const reload = html.slice(start, end);
  assert.equal((reload.match(/checkUpcomingStudentBirthdays\(\)/g)||[]).length, 1);
});


test('a late response from an older login attempt cannot overwrite the newer login error state', async () => {
  const start = html.indexOf('async function doLogin(loginAttemptId){');
  const end = html.indexOf('function renderTeacherAdminList(){', start);
  assert.ok(start >= 0 && end > start);
  const source = html.slice(start, end);
  const pending = [];
  let errorWrites = 0;
  let errorText = 'initial';
  const errorBox = {
    classList: { add() {}, remove() {} },
    get textContent() { return errorText; },
    set textContent(value) { errorWrites++; errorText = value; }
  };
  const elements = {
    'login-error': errorBox,
    'sel-teacher': { value: '' },
    'p-teacher': { value: '' },
    'u-admin': { value: '' },
    'p-admin': { value: '' }
  };
  const context = {
    window: { __r18LoginAttemptGeneration: 0, location: { search: '' } },
    document: { getElementById(id) { return elements[id] || null; } },
    navigator: { onLine: true },
    DASTYAR_CONFIG: { school: { tenantId: 'tenant-a', id: 'school-a' } },
    loginRole: 'teacher',
    sb: { auth: { getSession() { return new Promise(resolve => pending.push(resolve)); } } }
  };
  vm.createContext(context);
  vm.runInContext(source + '\nthis.runLogin = doLogin;', context);
  const oldAttempt = context.runLogin();
  const newAttempt = context.runLogin();
  assert.equal(pending.length, 2);
  pending[0]({ data: { session: null } });
  await oldAttempt;
  assert.equal(errorWrites, 2, 'the stale attempt must not write an error after its await');
  pending[1]({ data: { session: null } });
  await newAttempt;
  assert.equal(errorText, 'نام کاربری و رمز عبور را وارد کنید.');
  assert.equal(errorWrites, 3, 'only the current attempt may write the final error');
});

test('login attempts are generation-scoped and recursive completion preserves its token', () => {
  const start = html.indexOf('async function doLogin(loginAttemptId){');
  const end = html.indexOf('function renderTeacherAdminList(){', start);
  assert.ok(start >= 0 && end > start);
  const login = html.slice(start, end);
  assert.ok(login.includes('__r18LoginAttemptGeneration'));
  assert.ok(login.includes('if(!loginAttemptIsCurrent())return;'));
  assert.ok(login.includes('await doLogin(loginAttempt)'));
  assert.ok(login.includes('if(button&&loginAttemptIsCurrent())button.disabled=false'));
  const logoutStart = html.indexOf('async function doLogout(){');
  assert.ok(html.slice(logoutStart, logoutStart + 500).includes('__r18LoginAttemptGeneration='));
});
