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
  assert.equal(metadata.version, '2026.12.19.104.24');
  assert.equal(metadata.build, '20261219-teacher-attendance-nonblocking-v1');
  assert.ok(html.includes('release-version: 2026.12.19.104.24'));
  assert.ok(html.includes('release-build: 20261219-teacher-attendance-nonblocking-v1'));
  assert.match(sw, /var CACHE = CACHE_PREFIX \+ 'v109';/);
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
  const loginEnd = html.indexOf('async function doLogout(){', loginStart);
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

test('each explicit login gets an independent attempt epoch and stale attempts are rejected', () => {
  const start = html.indexOf('window.__r18LoginAttemptEpoch=Number(window.__r18LoginAttemptEpoch)||0;');
  const end = html.indexOf('async function doLogin(loginAttemptId){', start);
  assert.ok(start >= 0 && end > start);
  const helpers = html.slice(start, end);
  const context = { window: {} };
  vm.createContext(context);
  vm.runInContext(helpers, context);
  const first = context.beginR18LoginAttempt();
  const second = context.beginR18LoginAttempt();
  assert.equal(context.isR18LoginAttemptCurrent(first), false);
  assert.equal(context.isR18LoginAttemptCurrent(second), true);
});

test('late login responses cannot continue, and recursive completion preserves its attempt id', () => {
  const start = html.indexOf('async function doLogin(loginAttemptId){');
  const end = html.indexOf('function renderTeacherAdminList(){', start);
  assert.ok(start >= 0 && end > start);
  const login = html.slice(start, end);
  assert.match(login, /if\(!loginAttemptIsCurrent\(\)\)return false;[\s\S]*?const data=await response\.json\(\)\.catch/);
  assert.match(login, /await doLogin\(loginAttemptId\);/);
  assert.match(login, /queueR18AuthMutation\(function\(\)/);
  assert.match(login, /button&&loginAttemptIsCurrent\(\)/);
});


test('logout blocks new login attempts and serializes sign-out behind pending auth mutations', async () => {
  const loginStart = html.indexOf('async function doLogin(loginAttemptId){');
  const loginEnd = html.indexOf('function renderTeacherAdminList(){', loginStart);
  const login = html.slice(loginStart, loginEnd);
  assert.match(login, /if\(window\.__r18LogoutRunning\)return false;/);
  assert.match(login, /!window\.__r18LogoutRunning&&isR18LoginAttemptCurrent/);
  const logoutStart = html.indexOf('async function doLogout(){');
  const logoutEnd = html.indexOf('function closeR18AttendanceClassContext', logoutStart);
  const logout = html.slice(logoutStart, logoutEnd);
  assert.ok(logout.indexOf('if(window.__r18LogoutRunning)return;') < logout.indexOf('__r18LoginAttemptEpoch='));
  assert.match(logout, /queueR18AuthMutation\(function\(\)[\s\S]*?sb\.auth\.signOut\(\{scope:'local'\}\)/);
  assert.match(logout, /window\.__r18LogoutRunning=false/);
  assert.match(login, /r18SaveOfflineCredential\([\s\S]*?loginAttemptIsCurrent\)/);

  const queueStart = html.indexOf('var __r18AuthMutationQueue=Promise.resolve();');
  const queueEnd = html.indexOf('async function doLogin(loginAttemptId)', queueStart);
  const queueSource = html.slice(queueStart, queueEnd);
  const context = vm.createContext({ Promise });
  vm.runInContext(queueSource, context);
  const events = [];
  let finishOtp;
  const otp = context.queueR18AuthMutation(() => new Promise(resolve => {
    events.push('otp-start');
    finishOtp = () => { events.push('otp-finish'); resolve('verified'); };
  }));
  await Promise.resolve();
  const logoutSignOut = context.queueR18AuthMutation(async () => {
    events.push('logout-signout');
    return 'signed-out';
  });
  await Promise.resolve();
  assert.deepEqual(events, ['otp-start']);
  finishOtp();
  const results = await Promise.all([otp, logoutSignOut]);
  assert.deepEqual(results, ['verified', 'signed-out']);
  assert.deepEqual(events, ['otp-start', 'otp-finish', 'logout-signout']);
});
