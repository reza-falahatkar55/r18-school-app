import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const html = fs.readFileSync('index.html', 'utf8');

function between(startToken, endToken) {
  const start = html.indexOf(startToken);
  const end = html.indexOf(endToken, start + startToken.length);
  assert.ok(start >= 0 && end > start, 'source range exists: ' + startToken);
  return html.slice(start, end);
}

test('global Delta records request start, completion, page commit, and manager result', () => {
  const source = between('async function syncDelta(){', '\nvar R18_TABLE_SCOPED_NAMES=');
  for (const token of ['global_delta_started', 'global_delta_request_started',
    'global_delta_request_completed', 'global_delta_request_failed',
    'global_delta_page_committed', 'global_delta_completed',
    'manager_delta_check_completed']) {
    assert.ok(source.includes(token), 'missing global Delta diagnostic: ' + token);
  }
  assert.match(source, /durationMs/);
  assert.match(source, /events:events.length/);
  assert.match(source, /cursorScopeMatches:cursorScopeMatches()/);
});

test('successful empty Delta at sequence zero initializes only the current scoped cursor', () => {
  const source = between('async function syncDelta(){', '\nvar R18_TABLE_SCOPED_NAMES=');
  assert.ok(source.includes('if(!events.length){'));
  assert.ok(source.includes('if(!cursorScopeMatches()&&cursor===0)'));
  assert.ok(source.includes('if(!setCursor(0))throw new Error'));
  assert.match(source, /authenticated_empty_delta_at_origin/);
  assert.doesNotMatch(source, /localStorage\.clear\(|removeItem\(CURSOR_KEY\)/);
});

test('cursor scope audit reports only component match booleans, not stored identity values', () => {
  const source = between('function cursorScopeDiagnostics(){', '\nfunction cursorScopeMatches()');
  for (const token of ['tenantMatches', 'accountMatches', 'roleMatches', 'classScopeMatches', 'overallMatches']) {
    assert.ok(source.includes(token));
  }
  assert.doesNotMatch(source, /return\s*\{[^}]*stored\s*:/s);
  assert.match(html, /__r18GetCursorScopeDiagnostics/);
  assert.match(html, /جزئیات محدوده Cursor/);
});

test('table Delta records skipped, throttled, successful, and failed checks without exposing row payloads', () => {
  const source = between('async function syncR18TableScopedDelta(force){', '\nvar R18_SERVER_READ_LABELS=');
  for (const token of ['table_delta_started', 'table_delta_request_started',
    'table_delta_request_completed', 'table_delta_request_failed',
    'table_delta_completed', 'no_hydrated_tables', 'throttled',
    'manager_table_delta_check_completed']) {
    assert.ok(source.includes(token), 'missing table Delta diagnostic: ' + token);
  }
  assert.doesNotMatch(source, /student_id|full_name|message_text|record_payload/);
});

test('manager readable report displays Delta outcomes, event counts, durations, and scope breakdown', () => {
  const source = between('<script id="r18-local-freeze-diagnostic-v1">', '</script>');
  for (const token of ['manager_delta_check_started', 'manager_delta_check_completed',
    'manager_table_delta_check_started', 'manager_table_delta_check_completed']) {
    assert.ok(html.includes(token), 'missing runtime manager event: ' + token);
  }
  for (const token of ['cursorScopeBreakdown', 'durationMs', 'رویداد:', 'جزئیات محدوده Cursor']) {
    assert.ok(source.includes(token), 'missing report evidence: ' + token);
  }
  assert.doesNotMatch(source, /\bfetch\s*\(|sendBeacon|XMLHttpRequest/);
});

test('equivalent legacy cursor identity values are normalized only when all scope components match', () => {
  const helper = between('function cursorScopeMatches(){', 'function cursorValue(){');
  assert.match(helper, /function normalizeEquivalentR18CursorScope\(\)/);
  assert.match(helper, /stored\.every\(function\(value,index\)/);
  assert.match(helper, /localStorage\.setItem\(CURSOR_SCOPE_KEY,canonical\)/);
  assert.match(html, /if\(!cursorScopeMatches\(\)\)normalizeEquivalentR18CursorScope\(\)/);
});

test('manager secondary-table Delta cannot report success while no table is hydrated', () => {
  const source = between('async function syncR18TableScopedDelta(force){', '\nvar R18_SERVER_READ_LABELS=');
  assert.match(source, /var managerBaselineComplete=function\\(candidate\\)/);\n  assert.match(source, /await hydrateR18InitialTables\\(context\\)/);\n  assert.match(source, /Manager secondary-table baseline is incomplete/);
  assert.match(source, /await hydrateR18InitialTables\(context\)/);
  assert.match(source, /reason:'no_hydrated_tables'/);
  assert.match(source, /ok:false,skipped:true/);
  assert.match(source, /No secondary tables were hydrated/);
});

test('secondary-table baseline is read-back verified and its completion or failure is reportable', () => {
  const source = between('async function hydrateR18InitialTables(context,allowDuringBaseline){', '\nwindow.__r18HydrateInitialTables=');
  for (const token of ['table_baseline_started', 'table_baseline_completed', 'table_baseline_failed',
    'hydratedCount!==roleTables.length']) {
    assert.ok(source.includes(token), 'missing hydration guarantee: ' + token);
  }
  assert.match(html, /await persistR18SnapshotBeforeCursor\(cache/);
  const report = between('var managerScopeFingerprintNow=managerScopeFingerprint();', 'ms.baselineEvidence=');
  assert.match(report, /tableBaselineFailure/);
  assert.match(report, /tableBaselineEvidence/);
  assert.match(html, /وضعیت baseline جدول‌های ثانویه/);
});
