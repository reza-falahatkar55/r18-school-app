import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const html = fs.readFileSync('index.html', 'utf8');
const migration = fs.readFileSync('supabase/migrations/20261227190000_r18_complete_local_first_delta_coverage.sql', 'utf8');
const messageMigration = fs.readFileSync('supabase/migrations/20261227200000_r18_teacher_message_local_first_rpc.sql', 'utf8');

const scopedTables = [
  'sa_scores','sa_competencies','sa_finance','sa_student_guidance','sa_documents',
  'sa_achievements','sa_weekly_schedules','sa_homework_tasks',
  'sa_homework_feedback','sa_class_homework','sa_class_homework_feedback',
  'sa_messages','sa_teacher_parent_link_permission'
];

test('manager baseline includes every role-authorized cache table and is mandatory before login completes', () => {
  assert.match(html, /var R18_TABLE_SCOPED_NAMES=\[/);
  for (const table of scopedTables) assert.ok(html.includes("'" + table + "'"), 'missing scoped table ' + table);
  assert.match(html, /function r18TablesForCurrentRole\(\)/);
  assert.match(html, /window\.__dastyarLocalFirstTablesReady=roleTables\.slice\(\)/);
  assert.match(html, /تکمیل baseline همه جدول‌های مدرسه ناموفق بود/);
  const returning = html.slice(html.indexOf("if(typeof originalReload==='function')window.reloadAll=async function(){"));
  assert.match(returning, /baselineFailed:true/);
});

test('teacher first class baseline includes all class-readable historical tables', () => {
  const start = html.indexOf('async function r18TeacherClassBaseline(classId,context)');
  const end = html.indexOf('async function r18SyncTeacherClassDelta(classId)', start);
  assert.ok(start >= 0 && end > start);
  const body = html.slice(start, end);
  for (const table of [
    'sa_students','sa_attendance','sa_activities','sa_evaluations','sa_discipline',
    'sa_documents','sa_scores','sa_competencies','sa_finance','sa_student_guidance',
    'sa_achievements','sa_weekly_schedules','sa_homework_tasks','sa_homework_feedback',
    'sa_class_homework','sa_class_homework_feedback'
  ]) assert.ok(body.includes("'" + table + "'"), 'teacher baseline missing ' + table);
  assert.ok(body.indexOf('get_sa_sync_class_watermark') < body.indexOf("r18FetchTeacherClassRows('sa_students'"));
  assert.ok(body.indexOf('r18PersistTeacherClassSnapshot(classId,context,true)') < body.indexOf('r18SaveTeacherClassState(classId,state,context)'));
});

test('returning teacher class metadata and class data are read from IndexedDB before any server baseline', () => {
  const start = html.indexOf('async function r18PrepareTeacherClassMetadata()');
  const end = html.indexOf('async function r18LoadTeacherClassMetadataOffline()', start);
  const metadata = html.slice(start, end);
  assert.ok(metadata.indexOf('r18LoadTeacherClassMetadataOffline()') < metadata.indexOf("from('sa_classes')"));
  assert.match(html, /window\.__r18IsLocalFirstTableReady=function\(table,classId\)/);
  assert.match(html, /window\.__r18EnsureLocalFirstTablesForClasses=async function\(tables,classIds\)/);
});

test('weekly schedules, achievements and homework use verified local rows rather than repeat full table reads', () => {
  const weeklyStart = html.indexOf('async function loadWeeklySchedules(force)');
  const weeklyEnd = html.indexOf('function selectedWeekly()', weeklyStart);
  const weekly = html.slice(weeklyStart, weeklyEnd);
  assert.match(weekly, /__r18IsLocalFirstTableReady/);
  assert.match(weekly, /cache\.weekly_schedules/);
  assert.ok(weekly.indexOf('return;') < weekly.indexOf("sb.from('sa_weekly_schedules')"));

  const achievementStart = html.indexOf('async function load(){', html.indexOf('dastyar-achievements-module-v1'));
  const achievementEnd = html.indexOf('function allowedStudent', achievementStart);
  const achievements = html.slice(achievementStart, achievementEnd);
  assert.match(achievements, /cache\.achievements/);
  assert.doesNotMatch(achievements, /sa_achievements_list/);

  const homeworkStart = html.indexOf('async function queryHomework(classIds)');
  const homeworkEnd = html.indexOf('function studentName', homeworkStart);
  const homework = html.slice(homeworkStart, homeworkEnd);
  assert.match(homework, /c\.homework_tasks/);
  assert.match(homework, /c\.homework_feedback/);
  assert.doesNotMatch(homework, /client\.from\('sa_homework_tasks'\)|client\.from\('sa_homework_feedback'\)/);
});

test('manager messages are restored from local baseline and not fetched as a full table on every open', () => {
  const start = html.indexOf('function loadSchoolMessages(forceMode)');
  const end = html.indexOf('async function deleteSchoolMessage', start);
  const loader = html.slice(start, end);
  assert.match(loader, /__r18IsLocalFirstTableReady\('sa_messages'\)/);
  assert.match(loader, /cache\.messages/);
  assert.ok(loader.indexOf('cache.messages') < loader.indexOf("sb.from('sa_messages')"));
});

test('Delta keeps queued offline writes and attendance-specific queued edits from being overwritten', () => {
  assert.match(html, /function r18PendingQueueTargetsRow\(queue,table,pk,id\)/);
  assert.match(html, /item\.payload!==undefined\?item\.payload:item\.body/);
  assert.match(html, /dastyar_pending_attendance_v1/);
  assert.match(html, /r18PendingAttendanceWrite/);
  assert.match(html, /r18PendingAttendanceDelete/);
  assert.match(html, /preservePending\?Object\.assign\(\{\},row,oldCachedRow\)/);
});

test('table baseline is paginated and cursor is saved only after IndexedDB read-back', () => {
  const start = html.indexOf('async function ensureR18TableHydrated(table,allowDuringBaseline,snapshotContext)');
  const end = html.indexOf('async function hydrateR18InitialTables(context,allowDuringBaseline)', start);
  const body = html.slice(start, end);
  assert.match(body, /pageSize=500/);
  assert.match(body, /query\.range\(offset,offset\+pageSize-1\)/);
  assert.ok(body.indexOf('persistR18SnapshotBeforeCursor(cache') < body.indexOf('state.hydrated.push(table)'));
  assert.ok(body.indexOf('state.hydrated.push(table)') < body.indexOf('saveR18TableSyncState(state,context)'));
});

test('teacher messages use a secure recipient-scoped baseline and Delta RPC, never manager-only REST reads', () => {
  assert.match(messageMigration, /CREATE OR REPLACE FUNCTION public\.get_sa_teacher_messages\(p_token text\)/);
  assert.match(messageMigration, /CREATE OR REPLACE FUNCTION public\.get_sa_sync_message_rows\(p_token text,p_ids text\[\]\)/);
  assert.match(messageMigration, /m\.to_user=v_username/);
  assert.match(messageMigration, /m\.recipient_usernames \? v_username/);
  assert.match(messageMigration, /a\.table_name NOT IN \('sa_users','sa_teacher_parent_link_permission'\)/);
  assert.match(html, /r18TableSyncRpc\('get_sa_teacher_messages'/);
  assert.match(html, /r18TableSyncRpc\('get_sa_sync_message_rows'/);
  assert.match(html, /await ensureR18TableHydrated\('sa_messages',true\)/);
  assert.match(html, /__r18IsLocalFirstTableReady\('sa_messages'\)/);
});
test('database change journal covers class-scoped and manager-only data tables', () => {
  for (const table of [
    'sa_achievements','sa_weekly_schedules','sa_homework_tasks','sa_homework_feedback',
    'sa_class_homework','sa_class_homework_feedback','sa_messages','sa_teacher_parent_link_permission'
  ]) {
    assert.ok(migration.includes("'" + table + "'"), 'migration missing ' + table);
  }
  assert.match(migration, /CREATE TRIGGER r18_capture_sync_change AFTER INSERT OR UPDATE OR DELETE/);
  assert.match(migration, /dastyar_private\.capture_school_sync_change\(\)/);
  assert.match(migration, /dastyar_private\.school_sync_scope/);
  assert.match(migration, /get_sa_sync_changes_by_class/);
  assert.match(migration, /get_sa_sync_changes_by_table/);
  assert.match(migration, /sa_class_homework_feedback/);
});

test('teacher Delta excludes manager-only message and permission rows, and secrets stay out of generic cache', () => {
  assert.match(migration, /v_role = 'teacher' AND allowed\.table_name NOT IN\s*\('sa_users','sa_messages','sa_teacher_parent_link_permission'\)/);
  assert.match(migration, /names\.table_name NOT IN\s*\('sa_users','sa_messages','sa_teacher_parent_link_permission'\)/);
  assert.doesNotMatch(migration, /'sa_student_photo_tokens'|'sa_shared_inbox_tokens'|'sa_shared_inbox_bootstrap'|'sa_parent_portal_packages'/);
  assert.doesNotMatch(html, /sa_parent_portal_packages:\{key:/);
});

test('manager table Delta cannot report success until all scoped secondary tables have verified local baselines', () => {
  const start = html.indexOf('async function syncR18TableScopedDelta(force)');
  const end = html.indexOf('var R18_SERVER_READ_LABELS=', start);
  assert.ok(start >= 0 && end > start);
  const source = html.slice(start, end);
  assert.match(source, /var managerBaselineComplete=function\(candidate\)/);
  assert.match(source, /candidate\.verified\[table\]===true/);
  assert.match(source, /localStorage\.getItem\(R18_TABLE_STATE_SCOPE_KEY\)!==r18TableSyncScope\(\)/);
  assert.match(source, /await hydrateR18InitialTables\(context\)/);
  assert.match(source, /Manager secondary-table baseline is incomplete/);
  assert.ok(source.indexOf('managerBaselineComplete(state)') < source.indexOf('get_sa_sync_changes_by_table'));
});

test('reused manager table markers require the durable IndexedDB table payload', () => {
  const start = html.indexOf('async function ensureR18TableHydrated(table,allowDuringBaseline,snapshotContext)');
  const end = html.indexOf('async function hydrateR18InitialTables(context,allowDuringBaseline)', start);
  assert.ok(start >= 0 && end > start);
  const body = html.slice(start, end);
  assert.match(body, /await window\.DastyarOffline\.loadSnapshot\(\)/);
  assert.match(body, /Array\.isArray\(persistedTableSnapshot\[key\]\)/);
  assert.match(body, /Array\.isArray\(persistedTableSnapshot\[key\]\)/);
  assert.match(body, /Missing table payload means the old marker is stale/);
  assert.match(html, /newlyHydrated:!!didHydrate,readBackPerformed:!!didHydrate/);
  assert.match(html, /persisted_verified_marker_and_indexeddb_table_present/);
  assert.match(html, /newlyHydrated:!!didHydrate,readBackPerformed:!!didHydrate/);
  assert.match(html, /persisted_verified_marker_and_indexeddb_table_present/);
  assert.ok(body.indexOf('if(!tableWasMissing&&activeSnapshotContext.snapshot&&Array.isArray(activeSnapshotContext.snapshot[key]))') < body.indexOf('// Missing table payload means the old marker is stale'));
  assert.match(body, /داده پایدار جدول .* در IndexedDB موجود نیست/);
});

test('manager baseline reads IndexedDB snapshot once and keeps initially missing tables pending', () => {
  const start = html.indexOf('async function hydrateR18InitialTables(context,allowDuringBaseline)');
  const end = html.indexOf('window.__r18HydrateInitialTables=hydrateR18InitialTables;', start);
  assert.ok(start >= 0 && end > start);
  const body = html.slice(start, end);
  assert.match(body, /var snapshotContext=\{loaded:false,snapshot:null,missingTables:\{\}\}/);
  assert.match(body, /window\.DastyarOffline\.loadSnapshot\(\)/);
  assert.match(body, /snapshotContext\.missingTables\[table\]=true/);
  assert.match(body, /ensureR18TableHydrated\(roleTables\[i\],!!allowDuringBaseline,snapshotContext\)/);
  assert.match(body, /delete snapshotContext\.missingTables\[roleTables\[i\]\]/);
  assert.match(body, /snapshotContext\.snapshot=JSON\.parse\(JSON\.stringify\(cache\)\)/);
});
