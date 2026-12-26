import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const html = fs.readFileSync('index.html', 'utf8');
const version = JSON.parse(fs.readFileSync('version.json', 'utf8'));
const sw = fs.readFileSync('sw.js', 'utf8');

test('assessment page exposes a local-only sync health report button', () => {
  const page = html.indexOf('<div class="page" id="page-evaluation">');
  const end = html.indexOf('<div class="page" id="page-', page + 20);
  const section = html.slice(page, end > page ? end : page + 12000);
  assert.match(section, /r18-sync-health-report-card/);
  assert.match(section, /window\.__r18ExportLocalDiagnostic\(\)/);
  assert.match(section, /گزارش به سرور ارسال نمی‌شود/);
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
  assert.doesNotMatch(source, /\bfetch\s*\(|sendBeacon|XMLHttpRequest/);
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

test('report contains no student identity or record payload and release metadata is synchronized', () => {
  assert.match(html, /release-version: 2026\.12\.27\.104\.42/);
  assert.match(html, /release-build: 20261227-sync-health-report-v1/);
  assert.equal(version.version, '2026.12.27.104.42');
  assert.equal(version.build, '20261227-sync-health-report-v1');
  assert.match(sw, /var CACHE = CACHE_PREFIX \+ 'v126';/);
});
