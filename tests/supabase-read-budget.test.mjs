import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const html = fs.readFileSync('index.html', 'utf8');

test('offline attendance baseline never attempts a Supabase request', () => {
  const start = html.indexOf('async function fetchAllAttendanceRows(');
  assert.notEqual(start, -1, 'attendance loader must exist');
  const offlineStart = html.indexOf('if(!navigator.onLine || window.isOffline){', start);
  const onlineStart = html.indexOf('const classScope=', offlineStart);
  assert.ok(offlineStart > start && onlineStart > offlineStart, 'offline and online paths must remain separate');
  const offline = html.slice(offlineStart, onlineStart);
  assert.match(offline, /useLocalAttendanceSnapshot\(/);
  assert.doesNotMatch(offline, /sb\.from\(/, 'offline path must not issue REST reads');
});

test('document list always reads the verified IndexedDB snapshot and never falls back to a full table query', () => {
  const start = html.indexOf('async function loadSchoolDocuments(');
  assert.notEqual(start, -1, 'document loader must exist');
  const end = html.indexOf('function ', start + 40);
  const loader = html.slice(start, end);
  assert.match(loader, /var localCacheOnly=true/);
  assert.match(loader, /cache\.documents/);
  assert.ok(loader.indexOf('if(localCacheOnly){') < loader.indexOf("else if(typeof sb!=='undefined'&&sb&&navigator.onLine"), 'the only remaining legacy network branch must be unreachable behind the constant true local-only gate');
  const refreshStart = html.indexOf('async function refreshDashboardDocumentCache()');
  const refreshEnd = html.indexOf('var __dastyarDashboardRecordsRefreshAt', refreshStart);
  const refresh = html.slice(refreshStart, refreshEnd);
  assert.match(refresh, /__r18IsLocalFirstTableReady/);
  assert.doesNotMatch(refresh, /sb\.from\('sa_documents'\)/);
});

test('document and photo cache scopes include the active tenant', () => {
  const scope = "String(currentSchoolTenantId()||'')+'|'+String(user&&user.role||'')+'|'+String(user&&(user.username||user.full_name)||'')";
  assert.ok(html.includes(scope), 'document cache scope must include tenant, role and user');
  assert.ok(html.includes("var photoScope=String(currentSchoolTenantId()||'')+'|'+String(user.role||'')+'|'+String(user.username||user.full_name||''),savedPhotoScope='',savedPhotoCacheScope='';"));
});

test('manager attendance reuses authoritative Delta cache after baseline', () => {
  const start = html.indexOf('async function refreshManagerAttendanceFromServer(');
  const fastPath = html.indexOf('if(window.__dastyarDeltaSyncReady&&!deltaCircuitOpen&&!forceServerRefresh){', start);
  const query = html.indexOf("var query=sb.from('sa_attendance')", start);
  assert.ok(start !== -1 && fastPath > start && query > fastPath);
  const fast = html.slice(fastPath, query);
  assert.match(fast, /return true;/);
  assert.match(fast, /fastPageId!=='attendance'&&fastPageId!=='absentees'/, 'class switching must not rebuild the hidden dashboard');
  assert.match(html.slice(start, fastPath), /forceServerRefresh/);
});

test('manager class/date changes do not wait for global Delta and retain the attendance-only fallback', () => {
  const start = html.indexOf('async function loadAttendance(skipServerReload)');
  const manager = html.indexOf("if(user&&(user.role==='admin'||user.role==='manager')&&navigator.onLine&&!window.isOffline&&typeof refreshManagerAttendanceFromServer==='function'){", start);
  const read = html.indexOf("refreshManagerAttendanceFromServer(date,classId,false,true)", manager);
  const end = html.indexOf("}else{", read);
  assert.ok(start !== -1 && manager > start && read > manager && end > read);
  const classSwitch = html.slice(manager, end);
  assert.doesNotMatch(classSwitch, /__dastyarDeltaSyncNow/, 'class switching must not wait for global Delta processing');
  assert.match(classSwitch, /refreshManagerAttendanceFromServer\(date,classId,false,true\)/);
  assert.match(classSwitch, /reloadDastyarTables\(\['sa_attendance'\]\)/, 'retain the existing attendance-only fallback');
});

test('global delta processing yields to the browser during large batches', () => {
  const start = html.indexOf('async function applyDeltaPage(events,includeTableScoped,context)');
  const end = html.indexOf('async function fetchAuthorizedDeltaPage(after)', start);
  assert.ok(start >= 0 && end > start, 'global delta page processor must exist');
  const apply = html.slice(start, end);
  assert.match(apply, /itemOffset%40===0/, 'large row batches must yield to the browser');
  assert.match(apply, /setTimeout\(resolve,0\)|setTimeout\(resolve,\s*0\)/, 'row processing must yield to the event loop');
  const syncStart = html.indexOf('async function syncDelta()');
  const syncEnd = html.indexOf('window.__dastyarDeltaSyncNow=syncDelta;', syncStart);
  assert.ok(syncStart >= 0 && syncEnd > syncStart, 'legacy delta sync must exist');
  const sync = html.slice(syncStart, syncEnd);
  assert.match(sync, /Incremental sync backlog exceeds safe page limit'[\s\S]*?setTimeout\(resolve,0\)/, 'legacy delta pages must yield between pages');
  const scopedStart = html.indexOf('async function syncR18TableScopedDelta(force)');
  const scopedEnd = html.indexOf('var r18LegacySyncDelta=syncDelta;', scopedStart);
  assert.ok(scopedStart >= 0 && scopedEnd > scopedStart, 'table-scoped delta sync must exist');
  const scoped = html.slice(scopedStart, scopedEnd);
  assert.match(scoped, /if\(page===39\)throw new Error\([^;]+;[\s\S]*?setTimeout\(resolve,0\)/, 'table-scoped delta pages must yield between pages');
});


test('Delta cache application indexes each affected table once instead of rescanning it per event', () => {
  const start = html.indexOf('async function applyDeltaPage(events,includeTableScoped,context)');
  const end = html.indexOf('var deltaUiTimer=null;', start);
  assert.ok(start >= 0 && end > start, 'Delta page processor must exist');
  const apply = html.slice(start, end);
  assert.match(apply, /var cacheIndexById=new Map\(\)/, 'existing cache rows must be indexed once per affected table');
  assert.match(apply, /cacheIndexById\.get\(item\.id\)/, 'each event must resolve its cached row through the index');
  assert.match(apply, /var removedCacheIds=new Set\(\)/, 'deletions must be collected for one final compaction');
  assert.match(apply, /if\(removedCacheIds\.size\)cacheRows=cacheRows\.filter/, 'deleted rows must be compacted once after the batch');
  assert.doesNotMatch(apply, /removeCacheRow\(|upsertCacheRow\(|cacheRows\.findIndex\(/, 'Delta events must not rescan the cache for every changed row');
});

test('manager attendance class refresh uses a linear merge and avoids snapshot writes for order-only changes', () => {
  const start = html.indexOf('async function refreshManagerAttendanceFromServer(');
  const end = html.indexOf('\n}\n\n(function setupDashboardLiveRefresh', start);
  assert.ok(start >= 0 && end > start, 'manager attendance refresh must exist');
  const refresh = html.slice(start, end);
  assert.match(refresh, /var preserved=\[\],previousScope=\[\]/, 'partition the old attendance cache into preserved rows and the selected class/date slice');
  assert.match(refresh, /var scopedById=new Map\(\)/, 'index only the selected class/date rows');
  assert.doesNotMatch(refresh, /next\.findIndex\(/, 'class refresh must not perform a full history scan per returned row');
  assert.match(refresh, /function sameAttendanceRows\(a,b\)/, 'compare attendance by row identity rather than array order');
  assert.match(refresh, /var changed=!sameAttendanceRows\(previousScope,nextScope\)/);
  assert.match(refresh, /var next=changed\?preserved\.concat\(nextScope\):previous/, 'preserve the existing cache and skip writes when the selected slice is unchanged');
  assert.match(refresh, /if\(changed\)\{try\{scheduleR18AttendanceSnapshotPersistence\(\);\}catch\(e\)\{\}\}/);
});

test('manager class panel reuses tenant baseline and Delta cache', () => {
  const start = html.indexOf('async function refreshManagerClasses(force)');
  const fast = html.indexOf('if(window.__dastyarDeltaSyncReady&&Array.isArray(cache.classes))', start);
  const network = html.indexOf("var result=await sb.from('sa_classes')", start);
  assert.ok(start !== -1 && fast > start && network > fast);
  const fastPath = html.slice(fast, network);
  assert.match(fastPath, /Array\.isArray\(cache\.classes\)/);
  assert.match(fastPath, /managerRows=cache\.classes\.slice\(\)/);
  assert.match(fastPath, /return true;/);
});

test('Delta keeps its cursor safe when a changed row cannot be read', () => {
  const start = html.indexOf('async function applyDeltaPage(events,includeTableScoped,context)');
  const end = html.indexOf('async function fetchAuthorizedDeltaPage(after)', start);
  assert.ok(start !== -1 && end > start);
  const delta = html.slice(start, end);
  assert.match(delta, /Delta row is not visible/);
  assert.match(delta, /cursor retained for safe retry/);
  assert.match(html.slice(html.indexOf('async function syncDelta()'), html.indexOf('window.__dastyarDeltaSyncNow=syncDelta;')), /setCursor\(cursor\)/);
});


test('cold-start baseline gates the dashboard class loader to prevent duplicate sa_classes reads', () => {
  const baseline = html.indexOf('// Gate secondary startup refreshes while the first full baseline is being assembled.');
  const original = html.indexOf('try{full=await originalReload.apply(this,arguments);}', baseline);
  const manager = html.indexOf('async function refreshManagerClasses(force)');
  const gate = html.indexOf('if(!force&&window.__dastyarDeltaBaselinePending)', manager);
  const network = html.indexOf("var result=await sb.from('sa_classes')", manager);
  assert.ok(baseline >= 0 && original > baseline, 'cold-start baseline must set its gate before reading tables');
  assert.ok(manager >= 0 && gate > manager && network > gate, 'manager class refresh must stop before issuing a duplicate query');
  assert.match(html.slice(gate, network), /return false;/, 'without a local class snapshot the duplicate request must be skipped');
});

test('successful full photo-list metadata is reused for 30 minutes while targeted Delta updates bypass it', () => {
  const start = html.indexOf('async function refreshStudentPhotosFromServer(');
  const end = html.indexOf('var studentPhotoRefreshPromise', start);
  const photo = html.slice(start, end);
  assert.match(photo, /savedPhotoCacheScope===photoScope/);
  assert.match(photo, /photoNow-photoCacheAt<1800000/);
  assert.match(photo, /if\(!targeted&&!forceRefresh&&!migrateLocal/);
  assert.match(photo, /if\(!targeted&&savedPhotoScope===photoScope&&photoAttempt>0&&photoNow-photoAttempt<300000\)/);
  assert.match(photo, /studentPhotoJson\('list',targeted\?\{student_ids:targetIds\}:\{\}\)/);
  assert.match(photo, /dastyar_student_photo_list_cache_scope_v1/);
});


test('teacher Delta sync never selects other teachers user rows outside the self-only RLS policy', () => {
  const start = html.indexOf('async function applyDeltaPage(events,includeTableScoped,context)');
  const gate = html.indexOf("if(table==='sa_users'&&user&&user.role==='teacher')", start);
  const ids = html.indexOf('var ids=items.filter', gate);
  assert.ok(start >= 0 && gate > start && ids > gate);
  const guard = html.slice(gate, ids);
  assert.match(guard, /String\(user\.id\|\|''\)/);
  assert.match(guard, /String\(item\.id\)===ownUserId/);
  assert.match(guard, /if\(!items\.length\)return;/);
});


test('Delta sa_users reads only the same safe profile columns used by the login baseline', () => {
  assert.match(html, /sa_users:\{key:'users',pk:'id',select:'tenant_id,id,username,full_name,role,class_ids'\}/);
  const start = html.indexOf('async function applyDeltaPage(events,includeTableScoped,context)');
  const query = html.indexOf("sb.from(table).select(cfg.select||'*').in(cfg.pk,batch)", start);
  assert.ok(start >= 0 && query > start, 'Delta fetch must honor the per-table safe projection');
});


test('simultaneous full reloads are coalesced only within the same tenant and user scope', () => {
  const marker = '<script id="r18-reloadall-singleflight-v1">';
  const start = html.indexOf(marker);
  const end = html.indexOf('</script>', start);
  assert.ok(start >= 0 && end > start, 'single-flight guard must be installed after the existing reload wrappers');
  const guard = html.slice(start, end);
  assert.match(guard, /var inFlight=Object\.create\(null\)/);
  assert.match(guard, /currentSchoolTenantId\(\)/, 'requests must be isolated by active school');
  assert.match(guard, /active\.id\|\|active\.username/);
  assert.match(guard, /active\.role/);
  assert.match(guard, /active\.class_ids/);
  assert.match(guard, /if\(inFlight\[key\]\)return inFlight\[key\]/);
  assert.match(guard, /finally\{if\(inFlight\[key\]===request\)delete inFlight\[key\];\}/);
  assert.match(guard, /if\(!key\)return original\.apply\(this,arguments\)/, 'never coalesce before tenant/user scope is known');
});


test('cold-start baseline keeps seven dashboard-critical tables and hydrates every role-scoped secondary table', () => {
  const reloadStart = html.indexOf('async function reloadAll()');
  const reloadEnd = html.indexOf('const previous={users:', reloadStart);
  assert.ok(reloadStart >= 0 && reloadEnd > reloadStart, 'core baseline must remain present');
  const baseline = html.slice(reloadStart, reloadEnd);
  const core = [
    "sb.from('sa_users')", "sb.from('sa_classes')", "sb.from('sa_students')",
    'fetchAllAttendanceRows()', "sb.from('sa_activities')", "sb.from('sa_evaluations')",
    "sb.from('sa_discipline')"
  ];
  for (const source of core) assert.ok(baseline.includes(source), 'missing core baseline source: ' + source);
  for (const deferred of ['sa_scores','sa_competencies','sa_finance','sa_student_guidance','sa_achievements','sa_weekly_schedules','sa_homework_tasks','sa_homework_feedback','sa_class_homework','sa_class_homework_feedback','sa_messages','sa_teacher_parent_link_permission']) {
    assert.ok(baseline.includes("Promise.resolve({data:null,error:null,deferred:true})"), 'deferred table placeholders must preserve the baseline result shape');
    assert.ok(html.includes("R18_TABLE_SCOPED_NAMES=['sa_scores','sa_competencies','sa_finance','sa_student_guidance','sa_documents','sa_achievements','sa_weekly_schedules','sa_homework_tasks','sa_homework_feedback','sa_class_homework','sa_class_homework_feedback','sa_messages','sa_teacher_parent_link_permission']"));
    assert.ok(html.includes(deferred), 'deferred table must remain represented in the sync contract: ' + deferred);
  }
  assert.match(html, /var baselineTablesFetched=!!\(u&&!u\.error&&c&&!c\.error&&s&&!s\.error&&a&&!a\.error&&ac&&!ac\.error&&ev&&!ev\.error&&di&&!di\.error\)/);
  assert.ok(html.indexOf('await window.__r18PersistSnapshotBeforeCursor(cache,fullReloadContextIsCurrent)') < html.indexOf('window.__dastyarDeltaBaselineTablesSuccess=true'));
  const deltaStart = html.indexOf('var TABLES={', html.indexOf('dastyar-persistent-delta-sync-20261205'));
  const deltaEnd = html.indexOf('\n};', deltaStart);
  assert.ok(deltaStart >= 0 && deltaEnd > deltaStart, 'Delta table map must remain present');
  const deltaMap = html.slice(deltaStart, deltaEnd);
  for (const table of ['sa_users','sa_classes','sa_students','sa_attendance','sa_scores','sa_competencies','sa_activities','sa_evaluations','sa_discipline','sa_finance','sa_student_guidance']) {
    assert.ok(deltaMap.includes(table + ':'), 'missing Delta mapping: ' + table);
  }
});

test('deferred tables are hydrated only when their feature loader is opened', () => {
  const lazyStart = html.indexOf('var R18_TABLE_SCOPED_NAMES=');
  const lazyEnd = html.indexOf('var r18LegacySyncDelta=syncDelta;', lazyStart);
  assert.ok(lazyStart >= 0 && lazyEnd > lazyStart);
  const lazy = html.slice(lazyStart, lazyEnd);
  assert.match(lazy, /get_sa_sync_changes_by_table/);
  assert.match(lazy, /state\.hydrated\.push\(table\)/);
  assert.match(lazy, /cache\[key\]=result\.data/);
  assert.match(lazy, /if\(user\.role==='teacher'\)/);
  for (const loader of ["r18WrapLazyLoader('loadFinance',['sa_finance'])","r18WrapLazyLoader('loadEvals',['sa_scores','sa_competencies']","r18WrapLazyLoader('loadChartStudents',['sa_scores','sa_competencies']","r18WrapLazyLoader('loadReportStudents',['sa_scores','sa_competencies','sa_finance','sa_student_guidance'])","r18WrapLazyLoader('openStudentDossier',['sa_scores','sa_competencies','sa_finance','sa_student_guidance'])","r18WrapLazyLoader('initMonthlyReportPage',['sa_scores','sa_competencies','sa_finance','sa_student_guidance'])"]) {
    assert.ok(html.includes(loader), 'missing lazy loader wiring: ' + loader);
  }
});

test('per-table watermark is captured before baseline and legacy global Delta cannot consume deferred-table events', () => {
  const wrapper = html.indexOf("var hasLocal=await loadLocalSnapshot();");
  const watermark = html.indexOf("await ensureR18TableWatermarks()", wrapper);
  const cursor = html.indexOf("var cursorPresent=", watermark);
  assert.ok(wrapper >= 0 && watermark > wrapper && cursor > watermark, 'watermark must be established before baseline or delta');
  const applyStart = html.indexOf('async function applyDeltaPage(events,includeTableScoped,context)');
  const filter = html.indexOf('if(!includeTableScoped&&tableScopedNames.indexOf(table)>=0)return;', applyStart);
  assert.ok(applyStart >= 0 && filter > applyStart, 'legacy global Delta must leave deferred tables for their own cursors');
  assert.match(html, /var R18_TABLE_STATE_KEY='dastyar_table_sync_state_v1'/);
  assert.match(html, /get_sa_sync_table_watermarks/);
  assert.match(html, /p_cursors:cursors,p_limit_per_table:100/);
});

test('already hydrated table navigation does not issue repeated table RPCs', () => {
  const start = html.indexOf('async function ensureR18TableHydrated(table,allowDuringBaseline,snapshotContext)');
  const end = html.indexOf('var r18LegacySyncDelta=syncDelta;', start);
  const section = html.slice(start, end);
  assert.match(section, /if\(state\.hydrated\.indexOf\(table\)>=0&&state\.verified&&state\.verified\[table\]===true&&Array\.isArray\(cache\[key\]\)\)\{/);
  assert.match(section, /await window\.DastyarOffline\.loadSnapshot\(\)/);
  assert.match(section, /Array\.isArray\(activeSnapshotContext\.snapshot\[key\]\)/);
  assert.match(html, /function r18WrapLazyLoader\(name,tables,after\)/);
  assert.match(html, /var didHydrate=false/);
  assert.match(html, /if\(didHydrate\)await syncR18TableScopedDelta\(true\)/);
  assert.match(html, /r18WrapLazyLoader\('openStudentDossier'/);
});

test('table-scoped RPC renews expired sync tokens before retrying', () => {
  const start = html.indexOf('async function r18TableSyncRpc(');
  const end = html.indexOf('async function ensureR18TableWatermarks(context)', start);
  assert.ok(start >= 0 && end > start);
  const rpc = html.slice(start, end);
  assert.match(rpc, /studentPhotoSessionToken=''/);
  assert.match(rpc, /SYNC_AUTH_\(REQUIRED\|INVALID_OR_EXPIRED\)/);
  assert.match(rpc, /response=await sb\.rpc\(functionName,payload\)/);
});

test('new per-table state always starts from a fresh watermark, never an old global cursor', () => {
  const start = html.indexOf('async function ensureR18TableWatermarks(context)');
  const end = html.indexOf('async function syncR18TableScopedDelta(force)', start);
  assert.ok(start >= 0 && end > start);
  const section = html.slice(start, end);
  assert.match(section, /r18TableSyncRpc\('get_sa_sync_table_watermarks',\{\},context\)/);
  assert.doesNotMatch(section, /legacyCursor|CURSOR_KEY/);
  assert.match(section, /hydrated=\(existing&&Array\.isArray\(existing\.hydrated\)\?existing\.hydrated:\[\]\)\.filter/);
});

test('deferred baseline preserves pending local edits without merging every stale snapshot row', () => {
  const start = html.indexOf('async function ensureR18TableHydrated(table,allowDuringBaseline,snapshotContext)');
  const end = html.indexOf('var r18LegacySyncDelta=syncDelta;', start);
  const section = html.slice(start, end);
  assert.match(section, /pendingLocalRows=previousRows\.filter/);
  assert.match(section, /_offline\|\|row\._savedAt\|\|row\._local_import/);
  assert.match(section, /cache\[key\]=mergeById\(cache\[key\],pendingLocalRows\)/);
  assert.doesNotMatch(section, /mergeLocalSchoolCacheIntoMemory\(\)/, 'old non-pending snapshot rows must not resurrect server-deleted records');
});

test('reload single-flight guard is an actual top-level script, not part of generated print HTML', () => {
  const marker = '<script id="r18-reloadall-singleflight-v1">';
  const start = html.indexOf(marker);
  const end = html.indexOf('</script>', start);
  const bodyEnd = html.lastIndexOf('</body>');
  assert.ok(start >= 0 && end > start && bodyEnd > end);
  assert.match(html.slice(start - 40, start), /<\/script>\s*$/);
  assert.match(html.slice(start, end), /window\.reloadAll=async function\(\)/);
  assert.match(html.slice(start, end), /currentSchoolTenantId\(\)/);
});

test('healthy Realtime plus Delta suppresses legacy full-table active-section polling', () => {
  const start = html.indexOf('async function refreshDastyarActiveSection(force,requestedTables)');
  const end = html.indexOf('async function reloadDastyarTables(tables)', start);
  assert.ok(start >= 0 && end > start);
  const section = html.slice(start, end);
  assert.ok(section.includes("if(!force&&!Array.isArray(requestedTables)&&__dastyarRealtimeSubscribed&&window.__dastyarDeltaSyncReady&&!(window.__dastyarIsDeltaCircuitOpen&&window.__dastyarIsDeltaCircuitOpen())){queueDastyarMinimalRealtimeSync();return true;}"), 'healthy Realtime should route the fallback through the coalesced Delta queue instead of full-table REST reads');
  assert.match(section, /if\(Array\.isArray\(requestedTables\)\)/, 'explicit table refreshes must remain available');
  assert.match(section, /__dastyarIsDeltaCircuitOpen/, 'the legacy fallback must remain available when Delta circuit is open');
});

test('Realtime startup does not issue an unnecessary eager sa_sync_pulse REST read', () => {
  const start = html.indexOf('function startDastyarPulseSeqFallback()');
  const end = html.indexOf('// اتصال Realtime مستقل', start);
  assert.ok(start >= 0 && end > start);
  const section = html.slice(start, end);
  assert.doesNotMatch(section, /\n\s*check\(\);/, 'initial change catch-up is handled by the Realtime SUBSCRIBED Delta');
  assert.match(section, /setInterval\(check,pulseInterval\)/, 'low-frequency fallback remains active if Realtime is unavailable');
  assert.match(section, /__dastyarRealtimeSubscribed\)return/, 'fallback stops polling once Realtime is healthy');
  assert.match(html, /if\(status==='SUBSCRIBED'\)[\s\S]{0,250}queueDastyarMinimalRealtimeSync\(\)/, 'successful Realtime subscription immediately catches up through Delta');
});


test('weekly reconnect retries only when the first refresh has not fully succeeded', () => {
  const declaration = html.indexOf("let weeklyServerRecords=[],weeklyLoadPromise=null,weeklyLastLoadAt=0,weeklyLastSuccessfulLoadAt=0,weeklyLastSuccessfulLoadTenantId='',weeklyOnlineRefreshGeneration=0;");
  assert.notEqual(declaration, -1, 'weekly refresh success and reconnect generation must be tracked');
  const loaderStart = html.indexOf('async function loadWeeklySchedules(force)');
  const loaderEnd = html.indexOf('function selectedWeekly()', loaderStart);
  assert.ok(loaderStart >= 0 && loaderEnd > loaderStart);
  const loader = html.slice(loaderStart, loaderEnd);
  assert.match(html, /let weeklyLoadContextKey='',weeklyLoadGeneration=0,weeklyLastLoadContextKey='';/);
  assert.match(loader, /if\(weeklyLoadPromise&&weeklyLoadContextKey===contextKey\)return weeklyLoadPromise;/);
  assert.match(loader, /if\(!requestIsCurrent\(\)\)return;/);
  assert.match(loader, /var weeklyRefreshConfirmed=true/);
  assert.match(loader, /if\(!uploaded\|\|uploaded\.error\)\{\s*weeklyRefreshConfirmed=false/);
  assert.match(loader, /else \{weeklyRefreshConfirmed=false;serverRows=serverRows\.concat\(pending\);\}/);
  assert.match(loader, /const weeklyLoadTenantId=String\(currentSchoolTenantId\(\)\|\|''\);/);
  assert.match(loader, /if\(weeklyRefreshConfirmed\)\{weeklyLastSuccessfulLoadAt=weeklyLastLoadAt;weeklyLastSuccessfulLoadTenantId=weeklyLoadTenantId;\}/);
  const onlineMarker = html.indexOf('var refreshGeneration=++weeklyOnlineRefreshGeneration;');
  const onlineStart = html.lastIndexOf("window.addEventListener('online',function(){", onlineMarker);
  const onlineEnd = html.indexOf("window.addEventListener('dastyar:weekly-sync-complete'", onlineMarker);
  assert.ok(onlineMarker > onlineStart && onlineEnd > onlineMarker, 'online reconnect handler must be present');
  const online = html.slice(onlineMarker, onlineEnd);
  assert.equal((online.match(/loadWeeklySchedules\(true\)/g) || []).length, 2);
  assert.equal((online.match(/weeklyLastSuccessfulLoadAt<onlineStartedAt/g) || []).length, 2);
  assert.equal((online.match(/String\(currentSchoolTenantId\(\)\|\|''\)===onlineTenantId/g) || []).length, 2);
  assert.equal((online.match(/String\(weeklyLastSuccessfulLoadTenantId\|\|''\)!==onlineTenantId/g) || []).length, 2);
  assert.match(online, /refreshGeneration===weeklyOnlineRefreshGeneration/);
});


test('version metadata, shell markers, and in-app updater agree', () => {
  const metadata = JSON.parse(fs.readFileSync('version.json', 'utf8'));
  assert.ok(html.includes('<!-- release-version: ' + metadata.version + ' -->'));
  assert.ok(html.includes('<!-- release-build: ' + metadata.build + ' -->'));
  assert.ok(html.includes("const CURRENT_VERSION = '" + metadata.version + "'"));
  assert.ok(html.includes("const CURRENT_BUILD = '" + metadata.build + "'"));
});


test('manager class refresh reuses a recent successful full baseline only for the same tenant', () => {
  const reloadStart = html.indexOf('async function reloadAll(){');
  const tenantCapture = html.indexOf("var fullReloadTenantId=String(currentSchoolTenantId()||'');", reloadStart);
  const baseline = html.indexOf('var baselineTablesFetched=!!', tenantCapture);
  assert.ok(reloadStart >= 0 && tenantCapture > reloadStart);
  const tenantStamp = html.indexOf('window.__dastyarLastFullReloadTenantId=fullReloadTenantId;', baseline);
  const timeStamp = html.indexOf('window.__dastyarLastFullReloadAt=Date.now();', tenantStamp);
  assert.ok(baseline >= 0 && tenantStamp > baseline && timeStamp > tenantStamp);
  const start = html.indexOf('async function refreshManagerClasses(force)');
  const reuse = html.indexOf('if(!force&&window.__dastyarLastFullReloadServerSuccess', start);
  const query = html.indexOf("var result=await sb.from('sa_classes')", start);
  assert.ok(start >= 0 && reuse > start && query > reuse);
  const guard = html.slice(reuse, query);
  assert.match(guard, /String\(window\.__dastyarLastFullReloadTenantId\|\|''\)===tenantId/);
  assert.match(guard, /Date\.now\(\)-Number\(window\.__dastyarLastFullReloadAt\|\|0\)<120000/);
  assert.match(guard, /managerRows=cache\.classes\.slice\(\)/);
  assert.match(guard, /managerCacheAt=Number\(window\.__dastyarLastFullReloadAt\|\|Date\.now\(\)\)/);
});


test('attendance UI ignores late responses after class, date, page, tenant, or account changes', () => {
  assert.match(html, /var __r18AttendanceLoadSequence=0/);
  assert.match(html, /function r18AttendanceLoadIsCurrent\(sequence,tenantId,classId,date,authGeneration,authUser\)/);
  const start = html.indexOf('async function loadAttendance(skipServerReload)');
  const end = html.indexOf('function setAtt(', start);
  const loader = html.slice(start, end);
  assert.match(loader, /const loadSequence=\+\+__r18AttendanceLoadSequence/);
  assert.match(loader, /const loadAuthGeneration=Number\(window\.__r18AuthContextGeneration\|\|0\)/);
  assert.match(loader, /r18AttendanceLoadIsCurrent\(loadSequence,loadTenantId,classId,date,loadAuthGeneration,loadUser\)\)return/);
  assert.match(loader, /if\(!r18AttendanceLoadIsCurrent\(loadSequence,loadTenantId,classId,date,loadAuthGeneration,loadUser\)\)return/);
});

test('manager attendance requests are coalesced by tenant, date, class, and active account', () => {
  assert.match(html, /var __dastyarManagerAttendanceRefreshPromises=Object\.create\(null\)/);
  const start = html.indexOf('async function refreshManagerAttendanceFromServer(');
  const end = html.indexOf('(function setupDashboardLiveRefresh()', start);
  const section = html.slice(start, end);
  assert.match(section, /var refreshKey=\[tenantId,day,classId,refreshAuthGeneration,refreshUserKey,String\(refreshUser&&refreshUser\.role\|\|''\)\]\.join\('\|'\)/);
  assert.match(section, /__dastyarManagerAttendanceRefreshPromises\[refreshKey\]/);
  assert.match(section, /refreshContextIsCurrent/);
});

test('full reload and active-section refresh discard responses after tenant or account context changes', () => {
  const reloadStart = html.indexOf('async function reloadAll(){');
  const reloadEnd = html.indexOf('function setRole(', reloadStart);
  const reload = html.slice(reloadStart, reloadEnd);
  assert.match(reload, /var fullReloadTenantId=String\(currentSchoolTenantId\(\)\|\|''\)/);
  assert.match(reload, /return String\(currentSchoolTenantId\(\)\|\|''\)===fullReloadTenantId/);
  assert.match(reload, /Number\(window\.__r18AuthContextGeneration\|\|0\)===fullReloadAuthGeneration/);
  assert.match(reload, /user===fullReloadUser/);
  assert.match(reload, /if\(!fullReloadContextIsCurrent\(\)\)return false/);
  const activeStart = html.indexOf('async function refreshDastyarActiveSection(');
  const activeEnd = html.indexOf('async function reloadDastyarTables(', activeStart);
  const active = html.slice(activeStart, activeEnd);
  assert.match(active, /var refreshTenantId=String\(currentSchoolTenantId\(\)\|\|''\)/);
  assert.match(active, /refreshAuthGeneration=Number\(window\.__r18AuthContextGeneration\|\|0\)/);
  assert.match(active, /user===refreshUser/);
  assert.match(active, /if\(!refreshContextIsCurrent\(\)\)return false/);
});


test('late manager attendance refresh never redraws or invalidates a different selected class/date', () => {
  const start = html.indexOf('async function refreshManagerAttendanceFromServer(');
  const end = html.indexOf('(function setupDashboardLiveRefresh()', start);
  const manager = html.slice(start, end);
  assert.match(manager, /pageId==='attendance'&&typeof loadAttendance==='function'/);
  assert.match(manager, /document\.getElementById\('at-class'\)[\s\S]{0,180}===classId/);
  assert.match(manager, /document\.getElementById\('at-date'\)[\s\S]{0,180}===day/);
  assert.doesNotMatch(manager, /if\(isAttendancePage&&typeof loadAttendance/);
});

test('active-section attendance refresh redraws only the same class and date it queried', () => {
  const start = html.indexOf('async function refreshDastyarActiveSection(');
  const end = html.indexOf('async function reloadDastyarTables(', start);
  const active = html.slice(start, end);
  assert.match(active, /var attendanceClassAtStart=/);
  assert.match(active, /var cl=attendanceClassAtStart,dt=attendanceDateAtStart/);
  assert.match(active, /pageId==='attendance'&&attendanceClassAtStart===String/);
  assert.match(active, /attendanceDateAtStart===String/);
});

test('attendance class switch does not recursively render or rebuild dashboard', () => {
  const start = html.indexOf('async function refreshManagerAttendanceFromServer(');
  const end = html.indexOf('\n}\n\n(function setupDashboardLiveRefresh', start);
  assert.ok(start >= 0 && end > start);
  const refresh = html.slice(start, end);
  assert.match(refresh, /callerWillRenderAttendance/);
  assert.match(refresh, /if\(pageId!=='attendance'&&pageId!=='absentees'\)/);
  assert.match(refresh, /if\(!callerWillRenderAttendance&&pageId==='attendance'/);
  const loadStart = html.indexOf('async function loadAttendance(skipServerReload)');
  const loadEnd = html.indexOf('function setAtt(', loadStart);
  const load = html.slice(loadStart, loadEnd);
  const teacherStart=load.indexOf("if(!skipServerReload&&loadUserRole==='teacher'");
  const teacherEnd=load.indexOf("if(!skipServerReload){",teacherStart);
  assert.ok(teacherStart>=0&&teacherEnd>teacherStart);
  const teacherPath=load.slice(teacherStart,teacherEnd);
  assert.match(teacherPath,/r18EnsureTeacherClassHydrated\(classId\)/);
  assert.match(teacherPath,/Promise\.resolve\(teacherClassSync\)/);
  assert.doesNotMatch(teacherPath,/refreshManagerAttendanceFromServer/);
  assert.doesNotMatch(teacherPath,/await refreshManagerAttendanceFromServer/);
});


test('attendance roster photo hydration is memoized and scoped to the selected class', () => {
  const start = html.indexOf('function loadAttendanceUI(){');
  const end = html.indexOf('function attendanceAwaitWithTimeout', start);
  const section = html.slice(start, end);
  assert.match(section, /applyStudentPhotosFromLocal\(classId,students\)/);
  assert.doesNotMatch(section, /2684c2a9-4404-4850-bcee-0fa33a1d7225|c1الف|saeediClassSafeRender/);
  assert.match(section, /students\.map\(s=>attendanceStudentCard\(s,/);
  const photoStart = html.indexOf('var __r18StudentPhotoMapLoaded=false;');
  const photoEnd = html.indexOf('var studentPhotoSessionToken=', photoStart);
  const photoHelpers = html.slice(photoStart, photoEnd);
  assert.match(photoHelpers, /if\(__r18StudentPhotoMapLoaded\)return __r18StudentPhotoMapCache/);
  assert.match(photoHelpers, /__r18StudentPhotoMapLoaded=false/);
  assert.match(photoHelpers, /students=students\.filter\(function\(s\)/);
});


test('global cursor scope canonicalizes equivalent JSON without adopting another identity', () => {
  const start = html.indexOf('function cursorScopeDiagnostics()');
  const end = html.indexOf('function cursorValue()', start);
  assert.ok(start >= 0 && end > start, 'cursor scope helpers must exist');
  const parserStart = html.indexOf('function parseR18TableScopeTuple(payload)');
  const parserEnd = html.indexOf('function normalizeEquivalentR18TableSyncScope()', parserStart);
  const parser = html.slice(parserStart, parserEnd);
  const helpers = parser + '\n' + html.slice(start, end);
  assert.match(helpers, /function cursorScopeMatches\(\)[\s\S]*return normalizeEquivalentR18CursorScope\(\)/);
  function run(stored, expected) {
    const values = new Map([['scope', stored]]);
    const context = {
      CURSOR_SCOPE_KEY: 'scope',
      localStorage: {
        getItem: key => values.has(key) ? values.get(key) : null,
        setItem: (key, value) => values.set(key, String(value))
      },
      cursorScopeValue: () => JSON.stringify(expected),
      window: {}
    };
    vm.runInNewContext(helpers + '\nresult = cursorScopeMatches();', context);
    return { result: context.result, stored: values.get('scope') };
  }
  const equivalent = run('[ "school-a", 42, "admin", "c1,c2" ]', ['school-a', '42', 'admin', 'c1,c2']);
  assert.equal(equivalent.result, true, 'same four identity components must be accepted despite JSON formatting/type representation');
  assert.equal(equivalent.stored, JSON.stringify(['school-a', '42', 'admin', 'c1,c2']), 'equivalent scope must be rewritten to canonical JSON');
  const mismatch = run(JSON.stringify(['school-a', 'other-account', 'admin', 'c1,c2']), ['school-a', '42', 'admin', 'c1,c2']);
  assert.equal(mismatch.result, false, 'a different account must remain invalid');
  assert.equal(mismatch.stored, JSON.stringify(['school-a', 'other-account', 'admin', 'c1,c2']), 'mismatched scope must not be overwritten');
});
