import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const html = fs.readFileSync('index.html', 'utf8');
const sw = fs.readFileSync('sw.js', 'utf8');
const version = JSON.parse(fs.readFileSync('version.json', 'utf8'));

test('104.58 release metadata and worker cache are synchronized', () => {
  assert.equal(version.version, '2026.12.28.104.62');
  assert.equal(version.build, '20261228-single-indexeddb-read-baseline-v10462');
  assert.ok(html.includes('release-version: 2026.12.28.104.62'));
  assert.ok(html.includes('release-build: 20261228-single-indexeddb-read-baseline-v10462'));
  assert.ok(sw.includes("var CACHE = CACHE_PREFIX + 'v149';"));
});

test('manager baseline records a scoped result for every secondary table', () => {
  assert.ok(html.includes("recordR18SyncEvent('table_baseline_table_checked'"));
  assert.ok(html.includes("verificationSource:didHydrate?'server_fetch_then_indexeddb_readback':'persisted_verified_marker_and_indexeddb_table_present'"));
  assert.ok(html.includes('indexedDbTablePresent:true'));
  assert.ok(html.includes('newlyHydratedTables:completed.slice()'));
  assert.ok(html.includes('reusedVerifiedTables:skipped.slice()'));
  assert.ok(html.includes('tableBaselineTableEvidenceCount'));
  assert.ok(html.includes('شاهد جدول '));
  assert.ok(html.includes('read-back انجام‌شده در همین baseline: '));
  assert.ok(html.includes('دارای نشانگر تأیید محلی: '));
  assert.ok(html.includes('read-back انجام‌شده در همین baseline: '));
  assert.ok(html.includes("return Number.isFinite(baselineStartAt)&&Number.isFinite(baselineEndAt)"));
  assert.ok(html.includes("activeTableCount:active.length,durationMs:Math.round(performance.now()-tableSyncStartedAt)"));
  assert.ok(html.includes("اجرا نشد؛ علت skip: "));
  assert.ok(html.includes("آیا اجرای Delta به‌صورت skip ثبت شد؟"));
  assert.ok(html.includes("at>=baselineStartAt&&at<=baselineEndAt"));
});

test('manager global cursor report uses the same four-part scope diagnostic as manager section', () => {
  assert.ok(html.includes("var globalCursorDiagnostics=typeof window.__r18GetCursorScopeDiagnostics==='function'?window.__r18GetCursorScopeDiagnostics():null;"));
  assert.ok(html.includes("report.sync.globalCursorScopeMatches=(reportRole==='admin'||reportRole==='manager')&&globalCursorDiagnostics?!!globalCursorDiagnostics.overallMatches"));
});
