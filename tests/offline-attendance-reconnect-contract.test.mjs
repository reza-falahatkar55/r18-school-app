import fs from 'node:fs';
import vm from 'node:vm';
import assert from 'node:assert/strict';

const html = fs.readFileSync('index.html', 'utf8');
const tag = '<script id="r18-offline-reconnect-gate-v1">';
const start = html.indexOf(tag);
const bodyStart = html.indexOf('>', start) + 1;
const end = html.indexOf('</script>', bodyStart);
assert.ok(start >= 0 && bodyStart > 0 && end > bodyStart, 'Reconnect gate script must exist');
const source = html.slice(bodyStart, end);
new vm.Script(source, { filename: 'offline-reconnect-gate.js' });

const listeners = new Map();
const timers = [];
let nextTimerId = 0;
const storage = new Map([['dastyar_pending_attendance_v1', JSON.stringify([
  { class_id: 'class-a', date: '1405/09/26', rows: [{ id: 'attendance-a' }] }
])]]);
const localStorage = {
  getItem(key) { return storage.has(key) ? storage.get(key) : null; },
  setItem(key, value) { storage.set(String(key), String(value)); },
  removeItem(key) { storage.delete(String(key)); }
};
const reconnectCalls = { mainQueue: 0, deletes: 0, documents: 0, delta: 0, refresh: 0 };
const window = {
  __r18OfflineReconnectGateInstalled: false,
  __r18OfflineSessionActive: true,
  __r18OfflineReconnectValidated: false,
  user: { id: 'manager-a', role: 'admin' },
  sb: {},
  DastyarOffline: { isLocalOnly() { return false; }, async sync() { reconnectCalls.mainQueue++; } },
  addEventListener(name, callback) { listeners.set(name, callback); },
  flushPendingAttendanceToServer: async function() {
    window.flushCalls++;
    localStorage.setItem('dastyar_pending_attendance_v1', '[]');
    return { ok: true, count: 1, left: 0 };
  },
  flushCalls: 0,
  syncPendingSchoolDocuments: async function() { reconnectCalls.documents++; return 0; },
  syncPendingSchoolDocumentDeletes: async function() { reconnectCalls.deletes++; return 0; },
  __dastyarDeltaSyncNow: async function() { reconnectCalls.delta++; return true; },
  refreshDastyarAfterReconnect: async function() { reconnectCalls.refresh++; return true; }
};
let validationCalls = 0;
const document = {
  visibilityState: 'visible',
  hidden: false,
  addEventListener(name, callback) { listeners.set('document:' + name, callback); }
};
function fakeSetTimeout(callback, delay) {
  const timer = { id: ++nextTimerId, callback, delay, cleared: false };
  timers.push(timer);
  return timer.id;
}
function fakeClearTimeout(id) {
  const timer = timers.find(item => item.id === id);
  if (timer) timer.cleared = true;
}
const context = {
  window, document, navigator: { onLine: true }, localStorage,
  user: window.user, sb: window.sb, DastyarOffline: window.DastyarOffline,
  setTimeout: fakeSetTimeout, clearTimeout: fakeClearTimeout,
  console,
  r18OfflineSyncBlocked() {
    return !!(window.__r18OfflineSessionActive && !window.__r18OfflineReconnectValidated);
  },
  async r18ValidateOfflineSessionOnReconnect() {
    validationCalls++;
    if (validationCalls === 1) return false; // transient first attempt
    window.__r18OfflineSessionActive = false;
    window.__r18OfflineReconnectValidated = true;
    return true;
  },
  refreshSyncStatusPanel() {}
};
vm.createContext(context);
vm.runInContext(source, context, { filename: 'offline-reconnect-gate.js' });

assert.equal(typeof window.__r18RetryPendingAttendance, 'function', 'Retry entry point must be exposed');
await window.__r18RetryPendingAttendance('test-first-attempt');
assert.equal(validationCalls, 1, 'First attempt must revalidate the offline session');
assert.equal(window.flushCalls, 0, 'No attendance write may occur before session revalidation');
const retryTimer = timers.find(item => !item.cleared && item.delay === 15000);
assert.ok(retryTimer, 'Transient revalidation failure must schedule a 15-second retry');

retryTimer.cleared = true;
await retryTimer.callback();
await new Promise(resolve => setImmediate(resolve));
assert.equal(validationCalls, 2, 'Backoff retry must re-attempt session revalidation');
assert.equal(window.flushCalls, 1, 'Attendance queue must flush after successful revalidation');
assert.deepEqual(reconnectCalls, { mainQueue: 1, deletes: 1, documents: 1, delta: 1, refresh: 1 },
  'Successful revalidation must preserve the existing full reconnect synchronization sequence');
assert.equal(JSON.parse(localStorage.getItem('dastyar_pending_attendance_v1')).length, 0,
  'The successful server-confirmed flush must clear the pending queue');
assert.equal(timers.some(item => !item.cleared && item.delay >= 15000), false,
  'No retry timer should remain after the queue is empty');

console.log('Offline attendance reconnect retry revalidates the tenant-bound session, retries transient failure, and stops after the queue is confirmed empty.');


// The actual flush must perform an independent server read-back before treating a
// queued attendance write as complete, and must not overwrite newer queue edits.
const flushAt = html.indexOf('async function flushPendingAttendanceToServer(){');
const flushEnd = html.indexOf('var __dastyarAttendanceFlushPromise', flushAt);
assert.ok(flushAt >= 0 && flushEnd > flushAt, 'Attendance flush implementation must exist');
const flushSource = html.slice(flushAt, flushEnd);
assert.ok(flushSource.includes("var verifyResponse=await attendanceFetchWithTimeout(verifyUrl,{method:'GET',headers:headers}"),
  'Every attendance flush must independently read the server rows back');
assert.ok(flushSource.includes('processedSnapshots.push(JSON.stringify(item));'),
  'Only server-confirmed queue snapshots may be marked processed');
assert.ok(flushSource.includes('finalizePendingAttendanceQueue(currentQueue,processedSnapshots)'),
  'Queue finalization must merge against the latest local queue instead of replacing it');
assert.ok(flushSource.includes('confirmedRows'),
  'Confirmed server rows must be applied to the local cache before queue completion');

const helperStart = html.indexOf('function finalizePendingAttendanceQueue(');
const helperEnd = html.indexOf('async function flushPendingAttendanceToServer(){', helperStart);
assert.ok(helperStart >= 0 && helperEnd > helperStart, 'Concurrency-safe queue finalizer must exist');
const helperSource = html.slice(helperStart, helperEnd);
const helperContext = {};
vm.createContext(helperContext);
vm.runInContext(helperSource + '\nthis.finalizePendingAttendanceQueue=finalizePendingAttendanceQueue;', helperContext);
const oldItem = { class_id: 'class-a', date: '1405/09/26', rows: [{ id: 'old', status: 'present' }] };
const changedItem = { class_id: 'class-a', date: '1405/09/26', rows: [{ id: 'new', status: 'late' }] };
const untouchedItem = { class_id: 'class-b', date: '1405/09/26', rows: [{ id: 'other', status: 'present' }] };
const mergedQueue = helperContext.finalizePendingAttendanceQueue(
  [changedItem, untouchedItem, oldItem],
  [JSON.stringify(oldItem)]
);
assert.deepEqual(JSON.parse(JSON.stringify(mergedQueue)), [changedItem, untouchedItem],
  'A successful in-flight snapshot may be removed, but a newer same-class/date queue edit must survive');


// Runtime exercise of the real queue flusher with a mocked REST server.
const attendanceFlushStart = html.indexOf('function finalizePendingAttendanceQueue(');
const attendanceFlushEnd = html.indexOf('var __dastyarAttendanceFlushPromise', attendanceFlushStart);
const attendanceFlushSource = html.slice(attendanceFlushStart, attendanceFlushEnd);
const tenantIdForTest = '123e4567-e89b-42d3-a456-426614174000';
const baseAttendanceRow = {
  tenant_id: tenantIdForTest,
  id: 'class-a_1405/09/26_student-a',
  student_id: 'student-a',
  class_id: 'class-a',
  date: '1405/09/26',
  status: 'present',
  revision: 2,
  updated_at: '2026-12-27T15:00:00.000Z'
};
function makeFlushHarness(serverRow, mutateQueueDuringReadback) {
  const initialItem = {
    class_id: 'class-a', date: '1405/09/26',
    rows: [{ id: baseAttendanceRow.id, student_id: 'student-a', class_id: 'class-a',
      date: '1405/09/26', status: 'present', expected_revision: 1 }],
    deleteStudentIds: [], deleteExpected: [], savedAt: 1
  };
  const storage = new Map([['dastyar_pending_attendance_v1', JSON.stringify([initialItem])]]);
  const local = {
    getItem(key) { return storage.has(key) ? storage.get(key) : null; },
    setItem(key, value) { storage.set(String(key), String(value)); },
    removeItem(key) { storage.delete(key); }
  };
  const cache = { attendance: [{
    ...baseAttendanceRow, status: 'unexcused', _offline: true, _savedAt: 1
  }] };
  let requests = [];
  const window = {
    SB_URL: 'https://example.supabase.co',
    DastyarOffline: {
      noteServerProbeSuccess() {},
      scheduleRecovery() {},
      setLocalOnly() {}
    }
  };
  const context = {
    window, navigator: { onLine: true }, localStorage: local, cache,
    SB_URL: 'https://example.supabase.co',
    currentSchoolTenantId() { return tenantIdForTest; },
    schoolRestHeaders: async extra => Object.assign({ Authorization: 'Bearer test' }, extra || {}),
    attendanceFetchWithTimeout: async (url, options) => context.fetch(url, options),
    attendanceAwaitWithTimeout: async promise => promise,
    r18MergeAttendanceConflictRows(conflicts) {
      const currentRows = conflicts.map(item => item && item.current).filter(Boolean);
      cache.attendance = currentRows;
    },
    r18MarkAttendanceQueueConflict(classId, date, conflicts) {
      const queue = JSON.parse(local.getItem('dastyar_pending_attendance_v1') || '[]');
      queue.forEach(item => {
        if (item.class_id === classId && item.date === date) {
          item.conflict = true;
          item.conflictDetails = conflicts;
        }
      });
      local.setItem('dastyar_pending_attendance_v1', JSON.stringify(queue));
    },
    r18AttendanceConflictMessage: () => 'conflict',
    toast() {},
    isAppOfflineNow: () => false,
    console,
    async fetch(url, options) {
      requests.push({ url: String(url), method: options.method, body: options.body || null, headers: options.headers || {} });
      if (options.method === 'POST') {
        const payload = JSON.parse(options.body);
        const requested = payload.p_rows[0];
        if (serverRow.status !== requested.status) {
          return {
            ok: true, status: 200,
            async text() { return JSON.stringify({
              ok: false, requested: 1, inserted: 0, applied: [], deleted: [],
              conflicts: [{ operation: 'upsert', id: requested.id, student_id: requested.student_id,
                class_id: requested.class_id, date: requested.date,
                expected_revision: requested.expected_revision, current: serverRow }]
            }); }
          };
        }
        return {
          ok: true, status: 200,
          async text() { return JSON.stringify({
            ok: true, requested: 1, inserted: 0, applied: [serverRow], deleted: [], conflicts: []
          }); }
        };
      }
      if (options.method === 'GET') {
        if (mutateQueueDuringReadback) local.setItem('dastyar_pending_attendance_v1', JSON.stringify([{
          class_id: 'class-a', date: '1405/09/26',
          rows: [{ id: baseAttendanceRow.id, student_id: 'student-a', class_id: 'class-a',
            date: '1405/09/26', status: 'late', expected_revision: 2 }],
          deleteStudentIds: [], deleteExpected: [], savedAt: 2
        }]));
        return { ok: true, status: 200, async text() { return JSON.stringify([serverRow]); } };
      }
      throw new Error('Unexpected request method: ' + options.method);
    }
  };
  vm.createContext(context);
  vm.runInContext(attendanceFlushSource + '\nthis.flushPendingAttendanceToServer=flushPendingAttendanceToServer;', context);
  return { context, local, cache, requests };
}

const successfulFlush = makeFlushHarness(baseAttendanceRow, false);
const successfulResult = await successfulFlush.context.flushPendingAttendanceToServer();
assert.equal(successfulResult.ok, true, 'A server-read-back-confirmed attendance row must complete');
assert.equal(successfulResult.left, 0, 'Confirmed attendance queue must be empty');
assert.equal(JSON.parse(successfulFlush.local.getItem('dastyar_pending_attendance_v1')).length, 0,
  'Queue item must be removed only after independent GET confirmation');
assert.equal(successfulFlush.cache.attendance[0].status, 'present',
  'Confirmed server row must replace the stale local snapshot');
assert.equal(successfulFlush.requests.filter(item => item.method === 'GET').length, 1,
  'A successful POST must be followed by an independent GET read-back');
const writeIndex = successfulFlush.requests.findIndex(item => item.method === 'POST');
const readbackIndex = successfulFlush.requests.findIndex(item => item.method === 'GET');
assert.ok(writeIndex >= 0, 'Offline queue flush must POST queued attendance rows before read-back');
assert.ok(writeIndex < readbackIndex, 'Attendance POST must complete before the independent GET read-back');
assert.ok(successfulFlush.requests[writeIndex].url.endsWith('/rest/v1/rpc/r18_apply_attendance_batch'),
  'Offline attendance writes must use the atomic revision-checked RPC');
const rpcBody = JSON.parse(successfulFlush.requests[writeIndex].body);
assert.equal(rpcBody.p_tenant_id, tenantIdForTest, 'RPC must be scoped to the active tenant');
assert.equal(rpcBody.p_rows[0].expected_revision, 1, 'RPC must include the base revision captured by the offline device');
assert.deepEqual(rpcBody.p_deletes, [], 'Row-only queue flush must not invent delete operations');


const staleServerRow = { ...baseAttendanceRow, status: 'unexcused' };
const staleFlush = makeFlushHarness(staleServerRow, false);
const staleResult = await staleFlush.context.flushPendingAttendanceToServer();
assert.equal(staleResult.ok, false, 'A stale server value must not be treated as a successful sync');
assert.equal(staleResult.left, 1, 'Unconfirmed attendance must remain queued');
assert.equal(JSON.parse(staleFlush.local.getItem('dastyar_pending_attendance_v1')).length, 1,
  'Queue must remain intact when server read-back disagrees');

const concurrentFlush = makeFlushHarness(baseAttendanceRow, true);
const concurrentResult = await concurrentFlush.context.flushPendingAttendanceToServer();
assert.equal(concurrentResult.ok, false, 'A newer edit created during read-back must remain pending');
assert.equal(concurrentResult.left, 1, 'Newer attendance edit must keep the retry active');
assert.equal(JSON.parse(concurrentFlush.local.getItem('dastyar_pending_attendance_v1'))[0].rows[0].status, 'late',
  'Newer queue entry must survive completion of the older in-flight flush');
assert.equal(concurrentFlush.cache.attendance[0].status, 'late',
  'Newer pending edit must remain visible over the confirmed older server row');


// Online attendance save must bound every potentially hanging network/session await,
// so the saving lock is always released by the existing finally block.
{
  const helperAt = html.indexOf('function attendanceAwaitWithTimeout(');
  const helperEnd = html.indexOf('async function schoolRestHeaders(extra)', helperAt);
  assert.ok(helperAt >= 0 && helperEnd > helperAt, 'Attendance timeout helpers must exist before REST session creation');
  const helperSource = html.slice(helperAt, helperEnd);
  assert.ok(helperSource.includes('Promise.race'), 'Session and network waits must have an enforced deadline');
  assert.ok(helperSource.includes('clearTimeout(timer)'), 'Timeout timers must be cleaned up');
  assert.ok(helperSource.includes('controller.abort()'), 'Timed-out fetches must be aborted where supported');
  const saveAt = html.indexOf('async function saveAttendance(){');
  const saveEnd = html.indexOf('async function loadAttHistory(){', saveAt);
  assert.ok(saveAt >= 0 && saveEnd > saveAt, 'Online attendance save function must exist');
  const saveSource = html.slice(saveAt, saveEnd);
  for (const token of [
    'attendanceAwaitWithTimeout(schoolRestHeaders(',
    'attendanceFetchWithTimeout(base+',
    'attendanceAwaitWithTimeout(response.text()',
    'attendanceAwaitWithTimeout(sb.from(\'sa_attendance\')',
    'finally{window.__dastyarSavingAttendance=false;}'
  ]) assert.ok(saveSource.includes(token), 'Attendance save must bound and release: ' + token);
  assert.ok(saveSource.includes('if(!response.ok)throw new Error'), 'HTTP write errors must still be surfaced');
  assert.ok(saveSource.includes('if(!attendanceQueuedAfterNetworkFailure&&!attendanceRowsConfirmed(saved))'), 'No success may be shown before server confirmation');
  assert.ok(saveSource.includes('if(!attendanceQueuedAfterNetworkFailure)rows.forEach(function(r){removePendingAttendanceRows'), 'Failed online writes must not be removed from the retry queue');
  assert.ok(saveSource.includes("sb.from('sa_attendance').upsert(rows,{onConflict:'tenant_id,id'})"), 'Online save must first use the authenticated Supabase SDK upsert path');
  assert.ok(saveSource.includes('attendanceQueuedAfterNetworkFailure=true'), 'A failed online transport must retain intended rows in the retry queue');
  assert.ok(saveSource.includes('localStorage.setItem(queueKey,JSON.stringify(pendingQueue))'), 'A failed online write must persist pending attendance locally');
  assert.ok(saveSource.includes('if(!attendanceQueuedAfterNetworkFailure&&!attendanceRowsConfirmed(saved))'), 'Locally queued rows must never be reported as server-confirmed');
}
