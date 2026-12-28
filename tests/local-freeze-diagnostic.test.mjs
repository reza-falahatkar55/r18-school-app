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

test('attendance pagination does not request an exact total count', () => {
  const start = html.indexOf('async function fetchAllAttendanceRows(classIds){');
  const end = html.indexOf('function persistLocalSchoolCache', start);
  assert.ok(start >= 0 && end > start);
  const source = html.slice(start, end);
  assert.doesNotMatch(source, /Prefer[^}]*count=exact/);
  assert.match(source, /'Range':offset\+'-'\+\(offset\+pageSize-1\)/);
  assert.match(source, /pageSize=500/);
  assert.match(source, /tenant_id=eq\./);
  assert.match(source, /classScope/);
});

test('diagnostic release metadata and service-worker shell cache are synchronized', () => {
  assert.equal(metadata.version, '2026.12.28.104.58');
  assert.equal(metadata.build, '20261228-manager-baseline-evidence-cursor-report-v10458');
  assert.ok(html.includes('release-version: 2026.12.28.104.58'));
  assert.ok(html.includes('release-build: 20261228-manager-baseline-evidence-cursor-report-v10458'));
  assert.match(sw, /var CACHE = CACHE_PREFIX \+ 'v145';/);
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

test('teacher logout preserves the local baseline and the shared Delta gate avoids forced full reload', () => {
  const logoutStart = html.indexOf('async function doLogout(){');
  const logoutEnd = html.indexOf('function closeR18AttendanceClassContext', logoutStart);
  assert.ok(logoutStart >= 0 && logoutEnd > logoutStart);
  const logout = html.slice(logoutStart, logoutEnd);
  assert.doesNotMatch(logout, /localStorage\.setItem\('dastyar_teacher_baseline_required_v1'/);
  assert.doesNotMatch(logout, /localStorage\.removeItem\('dastyar_school_snapshot_v1'/);
  const syncStart = html.indexOf('<script id="dastyar-persistent-delta-sync-20261205">');
  const syncEnd = html.indexOf('</script>', syncStart);
  assert.ok(syncStart >= 0 && syncEnd > syncStart);
  const sync = html.slice(syncStart, syncEnd);
  assert.doesNotMatch(sync, /teacherBaselineRequired|teacherBaselineVerified/);
  const shortcut = sync.indexOf('if(cursorPresent&&hasLocal){');
  assert.ok(shortcut >= 0);
  assert.match(sync.slice(shortcut, shortcut + 1400), /hydrateR18InitialTables\(returningContext\)/);
  assert.match(sync.slice(shortcut, shortcut + 1400), /await syncDelta\(\)/);
  assert.doesNotMatch(html, /dastyar-local-first-teacher-hydration/);
});

test('teacher cache reuse is governed by tenant, account, role, class scope, and auth generation', () => {
  assert.match(html, /function captureR18SyncContext\(\)/);
  assert.match(html, /function isCurrentR18SyncContext\(context\)/);
  assert.match(html, /return \{user:activeUser,tenantId:tenantId,generation:generation,userId:userId,role:role,classIds:classIds,key:/);
  assert.match(html, /if\(cursorPresent&&hasLocal\)[\s\S]*?var returningContext=captureR18SyncContext\(\)/);
  assert.doesNotMatch(html, /dastyar-local-first-teacher-hydration/);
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


test('top-bar logout immediately detaches the active class and does not wait behind pending auth mutations', () => {
  const loginStart = html.indexOf('async function doLogin(loginAttemptId){');
  const loginEnd = html.indexOf('function renderTeacherAdminList(){', loginStart);
  const login = html.slice(loginStart, loginEnd);
  assert.match(login, /if\(window\.__r18LogoutRunning\)return false;/);
  assert.match(login, /!window\.__r18LogoutRunning&&isR18LoginAttemptCurrent/);
  const logoutStart = html.indexOf('async function doLogout(){');
  const logoutEnd = html.indexOf('function closeR18AttendanceClassContext', logoutStart);
  const logout = html.slice(logoutStart, logoutEnd);
  assert.ok(logoutStart >= 0 && logoutEnd > logoutStart);
  assert.ok(logout.indexOf('__r18AuthContextGeneration') < logout.indexOf('user=null'));
  assert.ok(logout.indexOf('user=null') < logout.indexOf('await Promise.race'));
  assert.match(logout, /authClient\.signOut\(\{scope:'local'\}\)/);
  assert.match(logout, /setTimeout\(function\(\)\{resolve\(\{__r18LogoutTimeout:true\}\);\},3500\)/);
  assert.match(logout, /authClient\.storage\.removeItem\(authStorageKey\)/);
  assert.match(logout, /appRoot\.classList\.add\('hidden'\)/);
  assert.match(logout, /loginRoot\.classList\.remove\('hidden'\)/);
  assert.doesNotMatch(logout, /queueR18AuthMutation/);
  assert.doesNotMatch(logout, /localStorage\.removeItem\('r18_offline_auth_v1'\)/);
  assert.match(logout, /school cache, offline credentials and pending[\s\S]*?preserved/);
  assert.match(login, /r18SaveOfflineCredential\([\s\S]*?loginAttemptIsCurrent\)/);
});


test('login screen checks server reachability and does not expose an online teacher workspace before a verified class baseline', () => {
  const loginStart = html.indexOf('async function doLogin(loginAttemptId){');
  const loginEnd = html.indexOf('function renderTeacherAdminList(){', loginStart);
  assert.ok(loginStart >= 0 && loginEnd > loginStart);
  const login = html.slice(loginStart, loginEnd);
  const gate = login.indexOf('const runLoginBaselineReload=async function(timeoutMessage){');
  const reveal = login.indexOf("if(loginEl) loginEl.classList.add('hidden')");
  assert.ok(gate >= 0 && reveal > gate, 'server baseline must finish before the login screen is hidden');
  assert.match(login, /await runLoginBaselineReload\(/);
  assert.match(login, /__r18LoginBaselineInProgress=role==='teacher'/);
  assert.match(login, /if\(!context\)throw new Error/);
  assert.match(login, /dastyar_teacher_baseline_required_v1/);
  assert.match(login, /__dastyarLastFullReloadServerSuccess===true/);
  assert.match(login, /__dastyarDeltaBaselineTablesSuccess===true/);
  assert.match(login, /__dastyarAttendanceFetchWasRemote===true/);
  assert.match(login, /initialServerDataReady=true/);
  assert.match(login, /if\(!initialServerDataReady\)await reloadAll\(\)/);
  assert.match(login, /اتصال به سرور تأیید شد/);
  assert.match(login, /ورود به کلاس متوقف شد/);
});

test('login screen displays a live Supabase reachability result before credentials are submitted', () => {
  assert.match(html, /function probeLoginServerConnection\(\)/);
  assert.match(html, /fetch\(base\+'\/auth\/v1\/health'/);
  assert.match(html, /probeLoginServerConnection\(\);addHeaderToggle\(\)/);
  assert.match(html, /اتصال به سرور برقرار است/);
  assert.match(html, /اتصال به سرور تأیید نشد/);
});


test('baseline is not accepted until the IndexedDB snapshot is persisted and verified', () => {
  const start = html.indexOf('async function reloadAll(){');
  const end = html.indexOf('function setRole(', start);
  assert.ok(start >= 0 && end > start);
  const source = html.slice(start, end);
  assert.ok(source.includes('var baselineTablesFetched=!!'));
  const persist = source.indexOf('await window.__r18PersistSnapshotBeforeCursor(cache,fullReloadContextIsCurrent)');
  const accepted = source.indexOf('window.__dastyarDeltaBaselineTablesSuccess=true');
  assert.ok(persist >= 0 && accepted > persist, 'baseline success must follow durable snapshot verification');
  assert.ok(source.includes('catch(snapshotError)'));
  assert.ok(source.includes('window.__dastyarDeltaBaselineTablesSuccess=false'));
});

test('core Delta persists each applied page before moving the global cursor', () => {
  const scriptStart = html.indexOf('<script id="dastyar-persistent-delta-sync-20261205">');
  const syncStart = html.indexOf('async function syncDelta(){', scriptStart);
  const syncEnd = html.indexOf('var R18_TABLE_SCOPED_NAMES', syncStart);
  assert.ok(scriptStart >= 0 && syncStart > scriptStart && syncEnd > syncStart);
  const source = html.slice(syncStart, syncEnd);
  const apply = source.indexOf('await applyDeltaPage(events,false,context)');
  const persist = source.indexOf('await persistR18SnapshotBeforeCursor(cache,function(){return isCurrentR18SyncContext(context);})', apply);
  const cursor = source.indexOf('if(!setCursor(cursor))', persist);
  assert.ok(apply >= 0 && persist > apply && cursor > persist);
});

test('table-scoped Delta and lazy hydration persist rows before saving their cursors or hydrated flags', () => {
  const start = html.indexOf('var R18_TABLE_SCOPED_NAMES');
  const end = html.indexOf('var originalPersist=', start);
  assert.ok(start >= 0 && end > start);
  const source = html.slice(start, end);
  const deltaStart = source.indexOf('async function syncR18TableScopedDelta(force)');
  const deltaEnd = source.indexOf('async function ensureR18TableHydrated', deltaStart);
  const delta = source.slice(deltaStart, deltaEnd);
  const apply = delta.indexOf('await applyDeltaPage(events,true,context)');
  const persist = delta.indexOf('await persistR18SnapshotBeforeCursor(cache,function(){return isCurrentR18SyncContext(context);})', apply);
  const save = delta.indexOf('if(!saveR18TableSyncState(state,context))', persist);
  assert.ok(apply >= 0 && persist > apply && save > persist);
  const hydrate = source.slice(deltaEnd);
  const mark = hydrate.indexOf("state.verified[table]=true");
  const hydratePersist = hydrate.indexOf('await persistR18SnapshotBeforeCursor(cache,function(){return isCurrentR18SyncContext(context);})');
  assert.ok(hydratePersist >= 0 && mark > hydratePersist, 'a table may be marked verified only after IndexedDB read-back');
  assert.match(hydrate, /state\.hydrated\.indexOf\(table\)>=0&&state\.verified&&state\.verified\[table\]===true/);
  assert.ok(hydrate.includes('if(!saveR18TableSyncState(state,context))throw'));
});

test('snapshot persistence fails closed when IndexedDB write or read-back fails', async () => {
  const start = html.indexOf('async function persistR18SnapshotBeforeCursor');
  const end = html.indexOf('window.__r18PersistSnapshotBeforeCursor=', start);
  assert.ok(start >= 0 && end > start);
  const source = html.slice(start, end);
  const saved = [];
  const context = {
    window: { DastyarOffline: {
      saveSnapshot: async value => { saved.push(JSON.parse(JSON.stringify(value))); },
      loadSnapshot: async () => saved[0]
    }},
    localStorage: { setItem() {} }
  };
  vm.createContext(context);
  vm.runInContext(source + String.fromCharCode(10) + 'this.persistR18SnapshotBeforeCursor=persistR18SnapshotBeforeCursor;', context);
  await context.persistR18SnapshotBeforeCursor({classes:[{id:'a'}]}, () => true);
  assert.equal(saved.length, 1);
  const failing = {
    window: { DastyarOffline: {
      saveSnapshot: async () => { throw new Error('quota'); },
      loadSnapshot: async () => null
    }},
    localStorage: { setItem() {} }
  };
  vm.createContext(failing);
  vm.runInContext(source + String.fromCharCode(10) + 'this.persistR18SnapshotBeforeCursor=persistR18SnapshotBeforeCursor;', failing);
  await assert.rejects(() => failing.persistR18SnapshotBeforeCursor({classes:[]}, () => true), /quota/);
});


test('baseline cursor storage failure clears all success markers before retry', () => {
  const marker = 'if(!setCursor(initialGlobalWatermark)){';
  const count = html.split(marker).length - 1;
  assert.equal(count, 2, 'both remaining baseline paths must fail closed when the initial cursor cannot be stored');
  const start = html.indexOf('if(!setCursor(initialGlobalWatermark)){');
  const end = html.indexOf('throw new Error', start);
  const failure = html.slice(start, end);
  for (const key of ['__dastyarLastFullReloadServerSuccess=false',"__dastyarLastFullReloadTenantId=''",'__dastyarLastFullReloadAuthGeneration=0','__dastyarDeltaBaselineTablesSuccess=false']) {
    assert.ok(failure.includes(key), 'cursor failure must clear ' + key);
  }
});


test('technical diagnostic report reads local snapshot, queues, sync cursors, browser storage, and resource timing only', () => {
  const start = html.indexOf('<script id="r18-local-freeze-diagnostic-v1">');
  const end = html.indexOf('</script>', start);
  assert.ok(start >= 0 && end > start);
  const tag = '<script id="r18-local-freeze-diagnostic-v1">';
  const source = html.slice(start + tag.length, end);
  new vm.Script(source, { filename: 'r18-local-diagnostic.js' });
  for (const token of [
    'async function collectTechnicalSnapshot()',
    'DastyarOffline.loadSnapshot()',
    'DastyarOffline.snapshotMetadata()',
    'DastyarOffline.pending()',
    'DastyarOffline.pendingDocuments()',
    'dastyar_pending_attendance_v1',
    'dastyar_pending_document_deletes_v1',
    'dastyarDocumentArchive.all()',
    'cachePendingUploads',
    'watermarks_initialized_no_table_baseline_yet',
    'indexeddb_updated_at',
    'dastyar_sync_cursor_v1',
    'dastyar_table_sync_state_v1',
    'performance.getEntriesByType',
    'navigator.storage.estimate',
    'transferBytesZeroOrUnavailableEntries',
    'httpMethodAvailable:false',
    'retryAttemptDetailsAvailable:false',
    'technicalSnapshot:technicalSnapshot'
  ]) {
    assert.ok(source.includes(token), 'diagnostic report must include ' + token);
  }
  assert.doesNotMatch(source, /\bfetch\s*\(|sendBeacon|XMLHttpRequest/);
  assert.doesNotMatch(source, /JSON\.stringify\(pending|events.*payload|authorization.*report/i);
  assert.doesNotMatch(source, /JSON\.stringify\(attendanceQueue|JSON\.stringify\(archivedDocuments|JSON\.stringify\(cachedDocuments/i);
  assert.match(source, /status=\['pending','queued','uploading','failed','deleting','deleted','synced'\]/, 'document queue details must be reduced to known status buckets');
});
test('secondary table Delta checks are throttled while the primary Delta feed always runs', () => {
  assert.match(html, /var R18_TABLE_SYNC_MIN_INTERVAL_MS=60000/);
  assert.match(html, /var R18_TABLE_SYNC_LAST_CHECK_KEY='dastyar_table_sync_last_check_v1'/);
  const start = html.indexOf('async function syncR18TableScopedDelta(force){');
  const end = html.indexOf('async function ensureR18TableHydrated(table,allowDuringBaseline){', start);
  assert.ok(start >= 0 && end > start);
  const scoped = html.slice(start, end);
  assert.match(scoped, /r18TableSyncLastCheckAt\(\)/);
  assert.match(scoped, /!force&&lastCheckAt>0&&Date\.now\(\)-lastCheckAt<R18_TABLE_SYNC_MIN_INTERVAL_MS/);
  assert.match(scoped, /saveR18TableSyncState\(state,context\)/);
  assert.match(scoped, /markR18TableSyncLastCheck\(context\)/);
  const wrapperStart = html.indexOf('syncDelta=async function(){', end);
  const wrapperEnd = html.indexOf('window.__dastyarDeltaSyncNow=syncDelta;', wrapperStart);
  assert.ok(wrapperStart >= 0 && wrapperEnd > wrapperStart);
  const wrapper = html.slice(wrapperStart, wrapperEnd);
  assert.match(wrapper, /await syncR18TableScopedDelta\(false\)/);
  assert.match(wrapper, /return r18LegacySyncDelta\.apply\(this,arguments\)/);
  assert.match(html, /await syncR18TableScopedDelta\(true\)/);
  assert.match(html, /teacherParentLinkPermissionPollTimer=window\.setInterval\(refreshTeacherParentLinkPermissionIfVisible,180000\)/);
});
