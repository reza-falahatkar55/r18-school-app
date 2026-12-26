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
  assert.equal(metadata.version, '2026.12.26.104.33');
  assert.equal(metadata.build, '20261226-local-diagnostic-queue-audit');
  assert.ok(html.includes('release-version: 2026.12.26.104.33'));
  assert.ok(html.includes('release-build: 20261226-local-diagnostic-queue-audit'));
  assert.match(sw, /var CACHE = CACHE_PREFIX \+ 'v117';/);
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

test('teacher logout forces a fresh assigned-class baseline before incremental sync', () => {
  const logoutStart = html.indexOf('async function doLogout(){');
  const logoutEnd = html.indexOf('function closeR18AttendanceClassContext', logoutStart);
  assert.ok(logoutStart >= 0 && logoutEnd > logoutStart);
  const logout = html.slice(logoutStart, logoutEnd);
  assert.match(logout, /dastyar_teacher_baseline_required_v1/);
  assert.match(logout, /tenantId:String\(currentSchoolTenantId\(\)\|\|'\'\)/);
  assert.match(logout, /accountId:String\(user\.account_id\|\|user\.id\|\|user\.username\|\|'\'\)/);
  const syncStart = html.indexOf('<script id="dastyar-persistent-delta-sync-20261205">');
  const syncEnd = html.indexOf('</script>', syncStart);
  assert.ok(syncStart >= 0 && syncEnd > syncStart);
  const sync = html.slice(syncStart, syncEnd);
  const forced = sync.indexOf('if(teacherBaselineRequired){');
  const shortcut = sync.indexOf('if(cursorPresent&&hasLocal){');
  assert.ok(forced >= 0 && shortcut > forced, 'teacher baseline must run before the cursor+snapshot Delta shortcut');
  assert.match(sync.slice(forced, shortcut), /originalReload\.apply\(baselineThis,baselineArgs\)/);
  assert.match(sync.slice(forced, shortcut), /__dastyarLastFullReloadAuthGeneration/);
  assert.match(sync.slice(forced, shortcut), /__dastyarDeltaBaselineTablesSuccess===true/);
  assert.match(sync.slice(forced, shortcut), /removeItem\('dastyar_teacher_baseline_required_v1'\)/);
});

test('teacher hydration is repeated after logout and re-login of the same username', async () => {
  const start = html.indexOf('<script id="dastyar-local-first-teacher-hydration">');
  const end = html.indexOf('</script>', start);
  assert.ok(start >= 0 && end > start);
  const source = html.slice(start + '<script id="dastyar-local-first-teacher-hydration">'.length, end);
  let reloadCount = 0;
  const context = {
    window: {
      __r18AuthContextGeneration: 1,
      __dastyarLastFullReloadTenantId: '',
      __dastyarLastFullReloadAuthGeneration: 0,
      __dastyarDeltaBaselineTablesSuccess: false,
      __dastyarAttendanceFetchWasRemote: false,
      reloadAll: async function () {
        reloadCount++;
        context.window.__dastyarLastFullReloadTenantId = 'school-a';
        context.window.__dastyarLastFullReloadAuthGeneration = context.window.__r18AuthContextGeneration;
        context.window.__dastyarDeltaBaselineTablesSuccess = true;
        context.window.__dastyarAttendanceFetchWasRemote = true;
        return true;
      }
    },
    user: { id: 'teacher-1', username: 'teacher-a', role: 'teacher', class_ids: ['class-1'] },
    cache: { students: [], classes: [] },
    currentSchoolTenantId: () => 'school-a'
  };
  vm.createContext(context);
  vm.runInContext(source, context);
  await context.window.reloadAll();
  await context.window.reloadAll();
  assert.equal(reloadCount, 1, 'a successful baseline may be reused within one authenticated session');
  context.window.__r18AuthContextGeneration++;
  await context.window.reloadAll();
  assert.equal(reloadCount, 2, 'the same username must hydrate again in the new auth generation');
});

test('failed or skipped teacher hydration is never marked complete', async () => {
  const start = html.indexOf('<script id="dastyar-local-first-teacher-hydration">');
  const end = html.indexOf('</script>', start);
  assert.ok(start >= 0 && end > start);
  const source = html.slice(start + '<script id="dastyar-local-first-teacher-hydration">'.length, end);
  let reloadCount = 0;
  const context = {
    window: {
      __r18AuthContextGeneration: 7,
      __dastyarLastFullReloadTenantId: 'school-a',
      __dastyarLastFullReloadAuthGeneration: 6,
      __dastyarDeltaBaselineTablesSuccess: true,
      __dastyarAttendanceFetchWasRemote: true,
      reloadAll: async function () { reloadCount++; return false; }
    },
    user: { id: 'teacher-1', username: 'teacher-a', role: 'teacher', class_ids: ['class-1'] },
    cache: { students: [], classes: [] },
    currentSchoolTenantId: () => 'school-a'
  };
  vm.createContext(context);
  vm.runInContext(source, context);
  await context.window.reloadAll();
  await context.window.reloadAll();
  assert.equal(reloadCount, 2, 'a skipped or stale reload must remain retryable');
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
  const gate = login.indexOf('const initialReloadResult=await withTimeout(reloadAll(),30000');
  const reveal = login.indexOf("if(loginEl) loginEl.classList.add('hidden')");
  assert.ok(gate >= 0 && reveal > gate, 'server baseline must finish before the login screen is hidden');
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
  const deltaStart = source.indexOf('async function syncR18TableScopedDelta()');
  const deltaEnd = source.indexOf('async function ensureR18TableHydrated', deltaStart);
  const delta = source.slice(deltaStart, deltaEnd);
  const apply = delta.indexOf('await applyDeltaPage(events,true,context)');
  const persist = delta.indexOf('await persistR18SnapshotBeforeCursor(cache,function(){return isCurrentR18SyncContext(context);})', apply);
  const save = delta.indexOf('if(!saveR18TableSyncState(state,context))', persist);
  assert.ok(apply >= 0 && persist > apply && save > persist);
  const hydrate = source.slice(deltaEnd);
  const mark = hydrate.indexOf('state.hydrated.push(table)');
  const hydratePersist = hydrate.indexOf('await persistR18SnapshotBeforeCursor(cache,function(){return isCurrentR18SyncContext(context);})');
  assert.ok(hydratePersist >= 0 && mark > hydratePersist);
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
  const marker = 'if(!setCursor(0)){';
  const count = html.split(marker).length - 1;
  assert.equal(count, 3, 'all baseline paths must fail closed when the initial cursor cannot be stored');
  const start = html.indexOf('if(!setCursor(0)){');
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
