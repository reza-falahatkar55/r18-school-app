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
assert.ok(flushSource.includes("var verifyResponse=await fetch(verifyUrl,{method:'GET',headers:headers});"),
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
