import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const html = fs.readFileSync('index.html', 'utf8');

test('logout preserves the reusable local baseline and does not request a forced teacher reload', () => {
  const start = html.indexOf('async function doLogout(){');
  const end = html.indexOf('function closeR18AttendanceClassContext', start);
  assert.ok(start >= 0 && end > start);
  const logout = html.slice(start, end);
  assert.match(logout, /__r18AuthContextGeneration/);
  assert.match(logout, /user=null/);
  assert.match(logout, /authClient\.signOut\(\{scope:'local'\}\)/);
  assert.doesNotMatch(logout, /localStorage\.setItem\('dastyar_teacher_baseline_required_v1'/);
  assert.doesNotMatch(logout, /localStorage\.removeItem\('dastyar_school_snapshot_v1'/);
  assert.doesNotMatch(logout, /localStorage\.removeItem\('dastyar_sync_cursor_v1'/);
  assert.doesNotMatch(logout, /indexedDB\.deleteDatabase|caches\.delete/);
});

test('returning login with a valid local snapshot and cursor uses Delta, not a full reload', () => {
  const wrapperStart = html.indexOf("if(typeof originalReload==='function')window.reloadAll=async function(){");
  const wrapperEnd = html.indexOf('\nfunction r18WrapLazyLoader', wrapperStart);
  assert.ok(wrapperStart >= 0 && wrapperEnd > wrapperStart);
  const wrapper = html.slice(wrapperStart, wrapperEnd);
  assert.doesNotMatch(wrapper, /teacherBaselineRequired|teacherBaselineVerified/);
  const returningStart = wrapper.indexOf('if(cursorPresent&&hasLocal){');
  const returningEnd = wrapper.indexOf('\n if(hasLocal){', returningStart);
  assert.ok(returningStart >= 0 && returningEnd > returningStart);
  const returning = wrapper.slice(returningStart, returningEnd);
  assert.match(returning, /hydrateR18InitialTables\(returningContext\)/);
  assert.match(returning, /await syncDelta\(\)/);
  assert.doesNotMatch(returning, /originalReload\.apply/);
  assert.match(returning, /isCurrentR18SyncContext\(returningContext\)/);
});

test('first baseline hydrates every scoped table once and persists it before it is marked hydrated', () => {
  assert.match(html, /var R18_TABLE_SCOPED_NAMES=\['sa_scores','sa_competencies','sa_finance','sa_student_guidance','sa_documents','sa_achievements','sa_weekly_schedules','sa_homework_tasks','sa_homework_feedback','sa_class_homework','sa_class_homework_feedback','sa_messages','sa_teacher_parent_link_permission'\]/);
  const helperStart = html.indexOf('async function hydrateR18InitialTables(context,allowDuringBaseline){');
  const helperEnd = html.indexOf('window.__r18HydrateInitialTables=hydrateR18InitialTables;', helperStart);
  assert.ok(helperStart >= 0 && helperEnd > helperStart);
  const helper = html.slice(helperStart, helperEnd);
  assert.match(helper, /var roleTables=r18TablesForCurrentRole\(\)/);
  assert.match(helper, /for\(var i=0;i<roleTables\.length;i\+\+\)/);
  assert.match(helper, /await ensureR18TableHydrated\(roleTables\[i\],!!allowDuringBaseline,snapshotContext\)/);
  assert.match(helper, /isCurrentR18SyncContext\(context\)/);
  assert.match(html, /try\{await hydrateR18InitialTables\(captureR18SyncContext\(\),true\);\}[\s\S]{0,300}window\.__dastyarDeltaBaselinePending=false;/);
  const hydrateStart = html.indexOf('async function ensureR18TableHydrated(table,allowDuringBaseline,snapshotContext){');
  const hydrateEnd = html.indexOf('async function hydrateR18InitialTables(context,allowDuringBaseline){', hydrateStart);
  const hydrate = html.slice(hydrateStart, hydrateEnd);
  assert.match(hydrate, /await persistR18SnapshotBeforeCursor\(cache/);
  assert.match(hydrate, /state\.hydrated\.push\(table\)/);
  assert.match(hydrate, /saveR18TableSyncState\(state,context\)/);
});

test('teacher session isolation and bounded real logout remain intact', () => {
  const start = html.indexOf('async function doLogout(){');
  const end = html.indexOf('function closeR18AttendanceClassContext', start);
  const logout = html.slice(start, end);
  assert.ok(logout.indexOf('__r18AuthContextGeneration') < logout.indexOf('user=null'));
  assert.ok(logout.indexOf('user=null') < logout.indexOf('authClient.signOut'));
  assert.match(logout, /setTimeout\(function\(\)\{resolve\(\{__r18LogoutTimeout:true\}\);\},3500\)/);
  assert.match(html, /function captureR18SyncContext\(\)/);
  assert.match(html, /function isCurrentR18SyncContext\(context\)/);
});


test('returning teacher login accepts only a verified local snapshot and tenant-bound Delta result', () => {
  const wrapperStart = html.indexOf("if(typeof originalReload==='function')window.reloadAll=async function(){");
  const wrapperEnd = html.indexOf('\nfunction r18WrapLazyLoader', wrapperStart);
  const wrapper = html.slice(wrapperStart, wrapperEnd);
  assert.match(wrapper, /snapshotVerified:!!\(snapshotLoaded&&snapshotValid&&cursorScopeMatches\(\)\)/);
  assert.match(wrapper, /tenantId:returningContext\.tenantId/);
  assert.match(wrapper, /authGeneration:returningContext\.generation/);
  assert.match(wrapper, /if\(ok\)return \{ok:true,delta:true,local:true/);
  const gateStart = html.indexOf('const remoteBaselineVerified=');
  const gateEnd = html.indexOf('if(!remoteBaselineVerified&&!returningLocalDeltaVerified)', gateStart);
  assert.ok(gateStart >= 0 && gateEnd > gateStart);
  const gate = html.slice(gateStart, gateEnd);
  assert.match(gate, /initialReloadResult\.snapshotVerified===true/);
  assert.match(gate, /initialReloadResult\.tenantId/);
  assert.match(gate, /initialReloadResult\.authGeneration/);
  assert.match(gate, /cursorScopeMatches\(\)/);
  assert.match(gate, /__dastyarDeltaSyncReady===true/);
  assert.match(gate, /classScopeComplete&&studentScopeComplete/);
  assert.ok(html.includes('if(!remoteBaselineVerified&&!returningLocalDeltaVerified)'));
  assert.match(gate, /window\.__dastyarAttendanceFetchWasRemote===true/);
});


test('teacher login waits for the initial local-first baseline to finish and verify its snapshot', () => {
  const wrapperStart = html.indexOf("if(typeof originalReload==='function')window.reloadAll=async function(){");
  const wrapperEnd = html.indexOf('\nfunction r18WrapLazyLoader', wrapperStart);
  assert.ok(wrapperStart >= 0 && wrapperEnd > wrapperStart);
  const wrapper = html.slice(wrapperStart, wrapperEnd);
  assert.match(wrapper, /if\(window\.__r18LoginBaselineInProgress\)/);
  assert.match(wrapper, /await withTimeout\(baselinePromise,55000/);
  assert.match(wrapper, /__dastyarLastFullReloadServerSuccess===true/);
  assert.match(wrapper, /__dastyarDeltaBaselineTablesSuccess===true/);
  assert.match(wrapper, /__dastyarAttendanceFetchWasRemote===true/);
  assert.match(wrapper, /baselinePending:true/);
  assert.match(html, /if\(window\.__dastyarFastNavigation&&!window\.__r18LoginBaselineInProgress\)return Promise\.resolve\(\)/);
  const loginStart = html.indexOf('const runLoginBaselineReload=async function(timeoutMessage){');
  const loginEnd = html.indexOf("if(initialReloadResult===false)throw new Error('بارگذاری اطلاعات مدرسه کامل نشد؛ ورود به کلاس متوقف شد.');", loginStart);
  assert.ok(loginStart >= 0 && loginEnd > loginStart);
  const loginGate = html.slice(loginStart, loginEnd);
  assert.match(loginGate, /window\.__r18LoginBaselineInProgress=role==='teacher'/);
  assert.match(loginGate, /role==='teacher'\?60000:30000/);
  assert.match(loginGate, /finally\{window\.__r18LoginBaselineInProgress=false;\}/);
});

test('verified login retries once when the local Delta circuit breaker deferred hydration', () => {
  const circuitHelper = html.indexOf('window.__dastyarResetDeltaCircuitAfterVerifiedLogin=function(){');
  assert.ok(circuitHelper >= 0);
  const loginStart = html.indexOf('const runLoginBaselineReload=async function(timeoutMessage){');
  const loginEnd = html.indexOf("if(initialReloadResult===false)throw new Error('بارگذاری اطلاعات مدرسه کامل نشد؛ ورود به کلاس متوقف شد.');", loginStart);
  assert.ok(loginStart >= 0 && loginEnd > loginStart);
  const loginGate = html.slice(loginStart, loginEnd);
  assert.match(loginGate, /initialReloadResult&&initialReloadResult\.circuitOpen===true/);
  assert.match(loginGate, /__dastyarResetDeltaCircuitAfterVerifiedLogin\(\)/);
  assert.match(loginGate, /initialReloadResult=await runLoginBaselineReload\(/);
  assert.match(loginGate, /loginAttemptIsCurrent\(\).*loginContextStillCurrent\(\)/s);
});
