import fs from 'node:fs';
import vm from 'node:vm';
import assert from 'node:assert/strict';

const html = fs.readFileSync('index.html', 'utf8');
const helperStart = html.indexOf('function enqueuePendingAttendanceDelete(');
const clearStart = html.indexOf('async function clearAttendance(studentId){');
const deleteRecordStart = html.indexOf('async function deleteAttendanceRecord(id){', clearStart);
assert.ok(helperStart >= 0 && clearStart > helperStart && deleteRecordStart > clearStart,
  'Offline attendance delete queue helper and clear handler must exist');

const helperSource = html.slice(helperStart, clearStart);
const clearSource = html.slice(clearStart, deleteRecordStart);
assert.ok(clearSource.includes('enqueuePendingAttendanceDelete(classId,date,studentId)'),
  'Clearing a server-backed or unknown attendance row must enqueue a delete tombstone');
assert.ok(clearSource.includes('await flushPendingAttendanceToServer()'),
  'Online clear must immediately attempt the queued server delete');
assert.ok(clearSource.includes('hasPendingAttendanceDelete(classId,date,studentId)'),
  'Clear must report server confirmation only after the delete tombstone is gone');
assert.ok(!clearSource.includes("sb.from('sa_attendance').delete()"),
  'Clear must not swallow a direct online-only delete failure');

const storage = new Map([['dastyar_pending_attendance_v1', JSON.stringify([
  { class_id: 'class-a', date: '1405/09/26', rows: [
    { student_id: 'student-a', id: 'attendance-a' },
    { student_id: 'student-b', id: 'attendance-b' }
  ], deleteStudentIds: ['student-c'], deleteAll: false }
])]]);
const localStorage = {
  getItem(key) { return storage.has(key) ? storage.get(key) : null; },
  setItem(key, value) { storage.set(String(key), String(value)); },
  removeItem(key) { storage.delete(key); }
};
const helperContext = { localStorage, Date, console };
vm.createContext(helperContext);
vm.runInContext(helperSource + '\nthis.enqueuePendingAttendanceDelete=enqueuePendingAttendanceDelete; this.hasPendingAttendanceDelete=hasPendingAttendanceDelete;', helperContext);
assert.equal(helperContext.enqueuePendingAttendanceDelete('class-a', '1405/09/26', 'student-a'), true);
let queued = JSON.parse(localStorage.getItem('dastyar_pending_attendance_v1'));
assert.deepEqual(queued[0].rows.map(row => row.student_id), ['student-b'],
  'A delete tombstone must cancel a queued upsert for the same student');
assert.deepEqual(queued[0].deleteStudentIds, ['student-c', 'student-a'],
  'Existing tombstones and the newly deleted student must both survive queue merge');
assert.equal(helperContext.hasPendingAttendanceDelete('class-a', '1405/09/26', 'student-a'), true);

// Exercise the actual production queue flusher against a mocked tenant-scoped REST API.
const flushStart = html.indexOf('function finalizePendingAttendanceQueue(');
const flushEnd = html.indexOf('var __dastyarAttendanceFlushPromise', flushStart);
assert.ok(flushStart >= 0 && flushEnd > flushStart, 'Production attendance queue flusher must exist');
const flushSource = html.slice(flushStart, flushEnd);

function makeHarness(deleteSucceeds) {
  const tenantId = '123e4567-e89b-42d3-a456-426614174000';
  const initial = { class_id: 'class-a', date: '1405/09/26', rows: [],
    deleteStudentIds: ['student-a'], deleteAll: false, savedAt: 1 };
  const map = new Map([['dastyar_pending_attendance_v1', JSON.stringify([initial])]]);
  const local = {
    getItem(key) { return map.has(key) ? map.get(key) : null; },
    setItem(key, value) { map.set(String(key), String(value)); },
    removeItem(key) { map.delete(key); }
  };
  const requests = [];
  const cache = { attendance: [{
    tenant_id: tenantId, id: 'attendance-a', student_id: 'student-a',
    class_id: 'class-a', date: '1405/09/26', status: 'unexcused'
  }] };
  const window = { SB_URL: 'https://example.supabase.co', DastyarOffline: {
    noteServerProbeSuccess() {}, scheduleRecovery() {}, setLocalOnly() {}
  }};
  const context = {
    window, navigator: { onLine: true }, localStorage: local, cache,
    SB_URL: 'https://example.supabase.co',
    currentSchoolTenantId() { return tenantId; },
    schoolRestHeaders: async extra => Object.assign({ Authorization: 'Bearer test' }, extra || {}),
    isAppOfflineNow: () => false,
    console,
    async fetch(url, options) {
      requests.push({ url: String(url), method: options.method });
      if (options.method === 'DELETE') return {
        ok: deleteSucceeds, status: deleteSucceeds ? 204 : 500,
        async text() { return deleteSucceeds ? '' : 'delete rejected'; }
      };
      if (options.method === 'GET') return {
        ok: true, status: 200, async text() { return '[]'; }
      };
      throw new Error('Unexpected request method: ' + options.method);
    }
  };
  vm.createContext(context);
  vm.runInContext(flushSource + '\nthis.flushPendingAttendanceToServer=flushPendingAttendanceToServer;', context);
  return { context, local, cache, requests };
}

const success = makeHarness(true);
const successResult = await success.context.flushPendingAttendanceToServer();
assert.equal(successResult.ok, true, 'A server-confirmed delete must complete the queue item');
assert.equal(successResult.left, 0, 'Confirmed delete tombstone must be removed from queue');
assert.equal(JSON.parse(success.local.getItem('dastyar_pending_attendance_v1')).length, 0,
  'Delete tombstone may be cleared only after independent GET confirms absence');
assert.equal(success.cache.attendance.length, 0, 'Confirmed deleted row must be removed from local cache');
assert.equal(success.requests.length, 2, 'Delete must be followed by an independent read-back');
assert.equal(success.requests[0].method, 'DELETE');
assert.ok(success.requests[0].url.includes('tenant_id=eq.'), 'DELETE must be tenant-scoped');
assert.ok(success.requests[0].url.includes('class_id=eq.class-a'), 'DELETE must be class-scoped');
assert.ok(success.requests[0].url.includes('date=eq.1405%2F09%2F26'), 'DELETE must be date-scoped');
assert.ok(success.requests[0].url.includes('student_id=in.'), 'DELETE must be student-scoped');
assert.equal(success.requests[1].method, 'GET', 'Independent server read-back must follow DELETE');

const failure = makeHarness(false);
const failureResult = await failure.context.flushPendingAttendanceToServer();
assert.equal(failureResult.ok, false, 'A rejected server DELETE must not be reported as success');
assert.equal(failureResult.left, 1, 'Failed delete tombstone must remain pending');
assert.equal(JSON.parse(failure.local.getItem('dastyar_pending_attendance_v1')).length, 1,
  'Failed server deletion must preserve the local retry queue');
assert.equal(failure.requests.length, 1, 'Read-back must not run after a rejected DELETE');

console.log('Offline attendance delete tombstones are queued, tenant-scoped, read-back verified, and retained on failure.');
