import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const html = fs.readFileSync('index.html', 'utf8');
const version = JSON.parse(fs.readFileSync('version.json', 'utf8'));
const sw = fs.readFileSync('sw.js', 'utf8');
const migration = fs.readFileSync('supabase/migrations/20261227120000_r18_teacher_per_class_sync.sql', 'utf8');

test('teacher login verifies only assigned class metadata, not a school-wide data baseline', () => {
  assert.match(html, /async function r18TeacherReloadAll\(\)/);
  assert.match(html, /if\(user&&user\.role==='teacher'\)return r18TeacherReloadAll\(\)/);
  assert.match(html, /teacherClassMetadataVerified===true/);
  assert.match(html, /window\.__dastyarTeacherClassMetadataVerified===true/);
  const helperStart = html.indexOf('async function r18PrepareTeacherClassMetadata');
  const helperEnd = html.indexOf('async function r18LoadTeacherClassMetadataOffline', helperStart);
  const metadata = html.slice(helperStart, helperEnd);
  assert.match(metadata, /r18LoadTeacherClassMetadataOffline\(\)/, 'returning teacher must reuse verified IndexedDB class metadata first');
  assert.match(metadata, /from\('sa_classes'\)/, 'only a missing or mismatched local class metadata snapshot may fall back to server');
  assert.doesNotMatch(metadata, /from\('sa_students'\)|from\('sa_attendance'\)|from\('sa_activities'\)/);
});

test('each class has its own tenant/account/class identity, IndexedDB snapshot and cursor', () => {
  const identityStart = html.indexOf('function r18TeacherClassIdentity(classId)');
  const identityEnd = html.indexOf('function r18TeacherClassSnapshotKey', identityStart);
  assert.ok(identityStart >= 0 && identityEnd > identityStart);
  const identity = html.slice(identityStart, identityEnd);
  assert.match(identity, /currentSchoolTenantId/);
  assert.match(identity, /r18TeacherClassAccountKey/);
  assert.match(identity, /classId/);
  assert.match(html, /saveClassSnapshot:function\(key,value\)/);
  assert.match(html, /loadClassSnapshot:function\(key\)/);
  assert.match(html, /R18_TEACHER_CLASS_STATE_KEY='dastyar_teacher_class_sync_state_v1'/);
  assert.match(html, /function r18GetTeacherClassState\(classId\)/);
});

test('class baseline captures watermark before class-only reads and verifies IndexedDB before saving cursor', () => {
  const start = html.indexOf('async function r18TeacherClassBaseline');
  const end = html.indexOf('async function r18SyncTeacherClassDelta', start);
  assert.ok(start >= 0 && end > start);
  const body = html.slice(start, end);
  const watermark = body.indexOf("get_sa_sync_class_watermark");
  const students = body.indexOf("r18FetchTeacherClassRows('sa_students','class_id'");
  const snapshot = body.indexOf('r18PersistTeacherClassSnapshot(classId,context,true)');
  const cursor = body.indexOf('r18SaveTeacherClassState(classId,state,context)');
  assert.ok(watermark >= 0 && students > watermark && snapshot > students && cursor > snapshot);
  assert.match(body, /'sa_attendance','class_id'/);
  assert.match(body, /'sa_activities','class_id'/);
  assert.match(body, /'sa_evaluations','class_id'/);
  assert.match(body, /'sa_discipline','class_id'/);
  assert.match(body, /'sa_documents','class_id'/);
  for (const table of ['sa_achievements','sa_weekly_schedules','sa_homework_tasks','sa_homework_feedback','sa_class_homework','sa_class_homework_feedback']) {
    assert.match(body, new RegExp("'" + table + "','class_id'"), 'teacher class baseline must include ' + table);
  }
  assert.match(body, /r18FetchTeacherClassStudentRows\('sa_scores'/);
  assert.match(body, /r18FetchTeacherClassStudentRows\('sa_competencies'/);
});

test('teacher Delta calls are per-class and do not fall through to the global cursor', () => {
  const start = html.indexOf('async function r18SyncTeacherClassDelta');
  const end = html.indexOf('function r18RefreshTeacherClassUi', start);
  const body = html.slice(start, end);
  assert.match(body, /get_sa_sync_changes_by_class/);
  assert.match(body, /p_class_id:String\(classId\)/);
  assert.match(body, /r18PersistTeacherClassSnapshot\(classId,context,true\)/);
  assert.match(body, /r18SaveTeacherClassState\(classId,state,context\)/);
  const overrideStart = html.indexOf('var r18PreviousDeltaSync=syncDelta');
  const overrideEnd = html.indexOf('window.__dastyarDeltaSyncNow=syncDelta', overrideStart);
  const override = html.slice(overrideStart, overrideEnd);
  assert.match(override, /if\(user&&user\.role==='teacher'\)/);
  assert.match(override, /r18SyncTeacherClassDelta\(classId\)/);
  const teacherBranchEnd = override.indexOf('return ok;');
  const managerFallback = override.indexOf('return r18PreviousDeltaSync.apply(this,arguments);');
  assert.ok(teacherBranchEnd >= 0 && managerFallback > teacherBranchEnd, 'only managers may fall through to the legacy school-wide cursor');
});

test('class-scoped Delta refuses to apply a row or tombstone from another class', () => {
  assert.match(html, /function r18TeacherDeltaRowBelongsToClass\(table,row,classId\)/);
  assert.match(html, /r18TeacherDeltaRowBelongsToClass\(table,row,String\(context\.classId\)\)/);
  assert.match(html, /r18TeacherDeltaRowBelongsToClass\(table,cachedDeleteRow,String\(context\.classId\)\)/);
});

test('database RPCs require a live teacher token and exact assigned class membership', () => {
  assert.match(migration, /CREATE OR REPLACE FUNCTION public\.get_sa_sync_class_watermark/);
  assert.match(migration, /CREATE OR REPLACE FUNCTION public\.get_sa_sync_changes_by_class/);
  assert.match(migration, /v_role <> 'teacher'/);
  assert.match(migration, /p_class_id = ANY\(v_class_ids\)/);
  assert.match(migration, /c\.scope_class_ids @> ARRAY\[p_class_id\]::text\[\]/);
  assert.match(migration, /REVOKE ALL ON FUNCTION public\.get_sa_sync_changes_by_class/);
});

test('release metadata matches per-class teacher local-first implementation', () => {
  assert.equal(version.version, '2026.12.28.104.58');
  assert.equal(version.build, '20261228-manager-baseline-evidence-cursor-report-v10458');
  assert.match(sw, /var CACHE = CACHE_PREFIX \+ 'v145';/);
});

test('class persistence never overwrites a class whose snapshot is not loaded in this session', () => {
  assert.match(html, /r18TeacherClassLoadedInMemory=Object\.create\(null\)/);
  assert.match(html, /if\(!r18TeacherClassLoadedInMemory\[context\.key\]\)/);
  assert.match(html, /state\.baselineComplete===true&&context&&r18TeacherClassLoadedInMemory\[context\.key\]/);
  assert.match(html, /await r18LoadExistingTeacherClassSnapshots\(\)/);
  assert.match(html, /needsBaseline:true/);
});

test('class snapshot merge preserves local document payload and student-specific local specs', () => {
  assert.match(html, /previous\.local_archive_data_url/);
  assert.match(html, /data\.customStudentSpecs&&typeof data\.customStudentSpecs==='object'/);
  assert.match(html, /customStudentSpecs:\(function\(\)/);
});
