import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const html = fs.readFileSync('index.html', 'utf8');
const version = JSON.parse(fs.readFileSync('version.json', 'utf8'));
const sw = fs.readFileSync('sw.js', 'utf8');

test('readable sync health report is located inside manager backup and restore panel', () => {
  const start = html.indexOf('id="dastyar-manager-backup-card"');
  const end = html.indexOf('<div class="wel">', start);
  assert.ok(start >= 0 && end > start);
  const section = html.slice(start, end);
  assert.match(section, /r18-sync-health-report-card|r18-sync-health-report-button/);
  assert.match(section, /__r18BuildReadableHealthReport/);
  assert.match(section, /__r18CopyReadableHealthReport/);
  assert.match(section, /r18-sync-health-report-output/);
  assert.match(section, /گزارش خواندنی/);
  assert.match(section, /کپی گزارش/);
  const evaluationStart = html.indexOf('<div class="page" id="page-evaluation">');
  const evaluationEnd = html.indexOf('<div class="page" id="page-', evaluationStart + 20);
  const evaluation = html.slice(evaluationStart, evaluationEnd > evaluationStart ? evaluationEnd : evaluationStart + 12000);
  assert.doesNotMatch(evaluation, /r18-sync-health-report/);
});

test('technical report checks each assigned teacher class snapshot read-only', () => {
  const start = html.indexOf('<script id="r18-local-freeze-diagnostic-v1">');
  const end = html.indexOf('</script>', start);
  const source = html.slice(start, end);
  assert.match(source, /dastyar_teacher_class_sync_state_v1/);
  assert.match(source, /loadClassSnapshot\(snapshotKey\)/);
  assert.match(source, /snapshotIdentityValid/);
  assert.match(source, /snapshotDataComplete/);
  assert.match(source, /serverBaselineRead/);
  assert.match(source, /deltaLastCheck/);
  assert.match(source, /teacher_class_baseline_server_reads/);
  assert.match(source, /teacher_class_snapshot_readback_verified/);
  assert.match(source, /teacher_class_delta_check_completed/);
  assert.match(source, /readableHealthReport\(report\)/);
  assert.match(source, /navigator\.clipboard\.writeText/);
  assert.doesNotMatch(source, /\bfetch\s*\(|sendBeacon|XMLHttpRequest/);
});

test('manager report exposes local baseline, cursor scope, table hydration, and Delta evidence', () => {
  const start = html.indexOf('<script id="r18-local-freeze-diagnostic-v1">');
  const end = html.indexOf('</script>', start);
  const source = html.slice(start, end);
  for (const token of ['managerSync', 'dastyar_table_sync_state_v1', 'dastyar_manager_backup_manifest_v1',
    'manager_baseline_server_reads', 'manager_snapshot_readback_verified',
    'manager_cursor_committed', 'manager_delta_check_completed', 'manager_table_delta_check_completed']) {
    assert.ok(source.includes(token), 'missing manager diagnostic: ' + token);
  }
  assert.match(source, /globalCursorScopeMatches/);
  assert.match(source, /tableStateScopeMatches/);
  assert.match(source, /function inspectManagerTableScope\(raw,expectedTenant,expectedTuple\)/);
  assert.match(source, /json_wrapper_depth_exceeded/);
  assert.match(source, /componentLengths/);
  assert.ok(source.includes('window.__r18GetManagerTableScopeDiagnostics(storedTableScope'));
  assert.ok(source.includes('ms.tableStateScopeExactMatch=!!tableScopeInspection.exactScopeMatches'));
  assert.ok(source.indexOf('var tableScopeInspection=') < source.indexOf('ms.tableStateScopeExactMatch=!!tableScopeInspection.exactScopeMatches'), 'table scope diagnostics must be initialized before reading exactScopeMatches');
  assert.ok(html.includes('window.__r18GetManagerTableScopeDiagnostics=r18ManagerTableScopeDiagnostics'));
  assert.match(source, /coreSnapshotComplete/);
});

test('manager returning login reuses local snapshot and uses Delta rather than repeating full baseline', () => {
  const start = html.indexOf('if(typeof originalReload===\'function\')window.reloadAll=async function(){');
  const end = html.indexOf('function r18WrapLazyLoader', start);
  assert.ok(start >= 0 && end > start);
  const source = html.slice(start, end);
  const returning = source.indexOf('if(cursorPresent&&hasLocal){');
  assert.ok(returning >= 0);
  const returningEnd = source.indexOf('if(hasLocal){', returning + 30);
  const returningBlock = source.slice(returning, returningEnd > returning ? returningEnd : source.length);
  assert.match(returningBlock, /await syncDelta\(\)/);
  assert.doesNotMatch(returningBlock, /originalReload\.apply/);
  assert.match(source, /if\(!cursorPresent&&window\.__dastyarIsDeltaCircuitOpen/);
  assert.match(source, /manager_baseline_started/);
  assert.match(source, /manager_cursor_committed/);
});

test('manager secondary-table baseline requires per-table IndexedDB read-back evidence before reuse', () => {
  const start = html.indexOf('async function ensureR18TableHydrated');
  const end = html.indexOf('async function hydrateR18InitialTables', start);
  assert.ok(start >= 0 && end > start);
  const hydrate = html.slice(start, end);
  assert.match(hydrate, /state\.verified\[table\]===true/);
  assert.match(hydrate, /await persistR18SnapshotBeforeCursor\(cache/);
  assert.match(hydrate, /state\.verified\[table\]=true/);
  const baselineStart = html.indexOf('async function hydrateR18InitialTables');
  const baselineEnd = html.indexOf('window.__r18HydrateInitialTables=', baselineStart);
  const baseline = html.slice(baselineStart, baselineEnd);
  assert.match(baseline, /verifiedCount!==roleTables\.length/);
  assert.match(baseline, /finalState\.verified\[table\]===true&&!!key&&Array\.isArray\(cache\[key\]\)/);
  assert.match(baseline, /verifiedCount:verifiedCount/);
  const reportStart = html.indexOf('<script id="r18-local-freeze-diagnostic-v1">');
  const reportEnd = html.indexOf('</script>', reportStart);
  const report = html.slice(reportStart, reportEnd);
  assert.match(report, /tableVerifiedCount/);
  assert.match(report, /read-back انجام‌شده در همین baseline: /);
});

test('baseline and Delta diagnostics are recorded only after successful read/persist stages', () => {
  const start = html.indexOf('async function r18TeacherClassBaseline');
  const end = html.indexOf('function r18RefreshTeacherClassUi', start);
  const source = html.slice(start, end);
  assert.ok(source.indexOf('teacher_class_baseline_server_reads') < source.indexOf('r18PersistTeacherClassSnapshot(classId,context,true)'));
  assert.ok(source.indexOf('teacher_class_snapshot_readback_verified') > source.indexOf('r18PersistTeacherClassSnapshot(classId,context,true)'));
  assert.ok(source.indexOf('teacher_class_cursor_committed') > source.indexOf('r18SaveTeacherClassState(classId,state,context)'));
  const deltaStart = html.indexOf('async function r18SyncTeacherClassDelta');
  const deltaEnd = html.indexOf('function r18RefreshTeacherClassUi', deltaStart);
  const delta = html.slice(deltaStart, deltaEnd);
  assert.match(delta, /teacher_class_delta_page_committed/);
  assert.match(delta, /teacher_class_delta_check_completed/);
  assert.match(delta, /r18PersistTeacherClassSnapshot\(classId,context,true\)/);
  assert.match(delta, /r18SaveTeacherClassState\(classId,state,context\)/);
});

test('manager baseline evidence is bound to the current manager table scope', () => {
  const start = html.indexOf('<script id="r18-local-freeze-diagnostic-v1">');
  const end = html.indexOf('</script>', start);
  const source = html.slice(start, end);
  assert.match(source, /function managerScopeFingerprint\(\)/);
  assert.match(source, /scopeFingerprint:managerScopeFingerprint\(\)/);
  assert.match(source, /function latestEvent\(type,classRef,scopeFingerprint\)/);
  assert.match(source, /managerScopeFingerprintNow\?latestEvent\('manager_table_baseline_completed',null,managerScopeFingerprintNow\):null/);
  assert.match(source, /managerScopeFingerprintNow\?latestEvent\('manager_table_baseline_failed',null,managerScopeFingerprintNow\):null/);
  assert.match(source, /manager_table_baseline_table_checked/);
  assert.match(source, /tableBaselineTableEvidenceCount/);
  assert.match(source, /tableBaselineReadBackCount/);
  assert.match(source, /tableDeltaSkipped/);
  assert.match(source, /tableDeltaActiveTableCount/);
  assert.match(source, /علت skip شدن Delta/);
  assert.match(source, /manager_table_baseline_started/);
  assert.match(source, /baselineStartAt/);
  assert.match(source, /read-back انجام‌شده در همین baseline/);
  assert.match(source, /var BUILD='20261228-single-indexeddb-read-baseline-v10462'/);
});

test('report is local-only, excludes student identity/payload, and release metadata is synchronized', () => {
  assert.match(html, /release-version: 2026.12.28.104.62/);
  assert.match(html, /release-build: 20261228-single-indexeddb-read-baseline-v10462/);
  assert.equal(version.version, '2026.12.28.104.62');
  assert.equal(version.build, '20261228-single-indexeddb-read-baseline-v10462');
  const diagnosticStart = html.indexOf('<script id="r18-local-freeze-diagnostic-v1">');
  const diagnosticEnd = html.indexOf('</script>', diagnosticStart);
  const diagnostic = html.slice(diagnosticStart, diagnosticEnd);
  assert.equal((diagnostic.match(/appVersion:'([^']+)'/g) || []).length, 2);
  assert.ok(diagnostic.includes("appVersion:'" + version.version + "'"));
  assert.ok(sw.includes("var CACHE = CACHE_PREFIX + 'v149';"));
});
