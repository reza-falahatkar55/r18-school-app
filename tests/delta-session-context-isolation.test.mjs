import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');

test('Delta work is bound to the exact authenticated teacher context', () => {
  const helperStart = html.indexOf('function captureR18SyncContext(){');
  const helperEnd = html.indexOf('\nfunction readJson(', helperStart);
  assert.ok(helperStart >= 0 && helperEnd > helperStart);
  const helper = html.slice(helperStart, helperEnd);
  assert.match(helper, /__r18AuthContextGeneration/);
  assert.match(helper, /currentSchoolTenantId/);
  assert.match(helper, /activeUser\.class_ids/);
  assert.match(helper, /user!==context\.user/);
  assert.match(helper, /function isCurrentR18SyncContext\(context\)/);
});

test('Delta rows are staged and never committed after their initiating session expires', () => {
  const start = html.indexOf('async function applyDeltaPage(events,includeTableScoped,context){');
  const end = html.indexOf('\nvar deltaUiTimer', start);
  assert.ok(start >= 0 && end > start);
  const apply = html.slice(start, end);
  assert.match(apply, /if\(context&&!isCurrentR18SyncContext\(context\)\)throw/);
  assert.match(apply, /cache\[cfg\.key\]\)\?cache\[cfg\.key\]\.slice\(\):\[\]/);
  assert.match(apply, /if\(context&&!isCurrentR18SyncContext\(context\)\)throw[\s\S]*?cache\[cfg\.key\]=cacheRows/);
  assert.match(apply, /deletedStudentIds\.forEach/);
  assert.match(apply, /await Promise\.all\(work\);\s*if\(context&&!isCurrentR18SyncContext\(context\)\)throw/);
});

test('legacy Delta sync uses per-session promises and checks context before cursor/UI updates', () => {
  const start = html.indexOf('async function syncDelta(){');
  const end = html.indexOf('\nvar R18_TABLE_SCOPED_NAMES', start);
  assert.ok(start >= 0 && end > start);
  const sync = html.slice(start, end);
  assert.match(sync, /captureR18SyncContext\(\)/);
  assert.match(sync, /deltaPromisesByContext\[context\.key\]/);
  assert.match(sync, /applyDeltaPage\(events,false,context\)/);
  const applied = sync.indexOf('await applyDeltaPage(events,false,context)');
  const persisted = sync.indexOf('await persistR18SnapshotBeforeCursor(cache,function(){return isCurrentR18SyncContext(context);})', applied);
  const cursor = sync.indexOf('if(!setCursor(cursor))', persisted);
  assert.ok(applied >= 0 && persisted > applied && cursor > persisted, 'snapshot must be durable before the global cursor is advanced');
  assert.match(sync, /refreshDeltaUi\(result,context\)/);
  assert.doesNotMatch(sync, /if\(deltaPromise\)return deltaPromise/);
});

test('table-scoped Delta sync and lazy hydration reject stale account responses', () => {
  const start = html.indexOf('async function syncR18TableScopedDelta(force){');
  const end = html.indexOf('\nasync function ensureR18TableHydrated', start);
  assert.ok(start >= 0 && end > start);
  const sync = html.slice(start, end);
  assert.match(sync, /r18TableSyncPromisesByContext\[context\.key\]/);
  assert.match(sync, /r18TableSyncRpc\([^;]+,context\)/);
  assert.match(sync, /applyDeltaPage\(events,true,context\)/);
  assert.match(sync, /refreshDeltaUi\([\s\S]*?context\)/);

  const hydrateStart = end + 1;
  const hydrateEnd = html.indexOf('\nvar r18LegacySyncDelta', hydrateStart);
  assert.ok(hydrateEnd > hydrateStart);
  const hydrate = html.slice(hydrateStart, hydrateEnd);
  assert.match(hydrate, /var context=captureR18SyncContext\(\)/);
  assert.match(hydrate, /if\(!isCurrentR18SyncContext\(context\)\)return false/);
  assert.match(hydrate, /saveR18TableSyncState\(state,context\)/);
});


test('Delta sync does not serialize different teacher sessions behind a global queue', () => {
  const start = html.indexOf('var r18LegacySyncDelta=syncDelta;');
  const end = html.indexOf('window.__dastyarDeltaSyncNow=syncDelta;', start);
  assert.ok(start >= 0 && end > start, 'the public Delta entry point must be present');
  const wrapper = html.slice(start, end);
  assert.match(wrapper, /syncDelta=async function\(\)/);
  assert.match(wrapper, /await syncR18TableScopedDelta\(false\)/);
  assert.match(wrapper, /r18LegacySyncDelta\.apply\(this,arguments\)/);
  assert.doesNotMatch(wrapper, /r18SyncSerialTail|r18SyncSerialByContext/);
  assert.match(html, /deltaPromisesByContext\[context\.key\]/);
  assert.match(html, /r18TableSyncPromisesByContext\[context\.key\]/);
});
test('deferred Delta UI refresh preserves the initiating teacher context', () => {
  const start = html.indexOf('async function refreshDeltaUi(result,context)');
  const end = html.indexOf('async function fetchAuthorizedDeltaPage(after)', start);
  assert.ok(start >= 0 && end > start);
  const refresh = html.slice(start, end);
  assert.match(refresh, /isCurrentR18SyncContext\(context\)\)refreshDeltaUi\(result,context\)/);
});
