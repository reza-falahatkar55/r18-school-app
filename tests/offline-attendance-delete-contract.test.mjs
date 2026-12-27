import fs from 'node:fs';
import vm from 'node:vm';
import assert from 'node:assert/strict';

const html = fs.readFileSync('index.html', 'utf8');
const helperStart = html.indexOf('function enqueuePendingAttendanceDelete(');
const clearStart = html.indexOf('async function clearAttendance(studentId){');
const deleteRecordStart = html.indexOf('async function deleteAttendanceRecord(id){');
assert.ok(helperStart >= 0 && clearStart > helperStart && deleteRecordStart > clearStart,
  'Offline attendance delete queue helper and history delete handler must exist');

const helperSource = html.slice(helperStart, clearStart);
const clearStartAt = html.indexOf('async function clearAttendance(studentId){');
const clearSource = html.slice(clearStartAt, deleteRecordStart);
assert.ok(clearSource.includes('enqueuePendingAttendanceDelete(classId,date,studentId,deleteBaseRow)'),
  'Clearing a server-backed or unknown attendance row must enqueue a revision-aware delete tombstone');
assert.ok(clearSource.includes('await flushPendingAttendanceToServer()'),
  'Online clear must immediately attempt the queued server delete');
assert.ok(clearSource.includes('hasPendingAttendanceDelete(classId,date,studentId)'),
  'Clear must report server confirmation only after the delete tombstone is gone');
assert.ok(!clearSource.includes("sb.from('sa_attendance').delete()"),
  'Clear must not issue an unguarded direct server delete');

const storage = new Map([['dastyar_pending_attendance_v1', JSON.stringify([
  { class_id: 'class-a', date: '1405/09/26', rows: [
    { student_id: 'student-a', id: 'attendance-a' },
    { student_id: 'student-b', id: 'attendance-b' }
  ], deleteStudentIds: ['student-c'], deleteExpected: [], deleteAll: false }
])]]);
const localStorage = {
  getItem(key) { return storage.has(key) ? storage.get(key) : null; },
  setItem(key, value) { storage.set(String(key), String(value)); },
  removeItem(key) { storage.delete(key); }
};
const helperContext = { localStorage, Date, console };
vm.createContext(helperContext);
vm.runInContext(helperSource + '\nthis.enqueuePendingAttendanceDelete=enqueuePendingAttendanceDelete; this.hasPendingAttendanceDelete=hasPendingAttendanceDelete;', helperContext);
const baseRow = { id: 'attendance-a', revision: 7 };
assert.equal(helperContext.enqueuePendingAttendanceDelete('class-a', '1405/09/26', 'student-a', baseRow), true);
let queued = JSON.parse(localStorage.getItem('dastyar_pending_attendance_v1'));
assert.deepEqual(queued[0].rows.map(row => row.student_id), ['student-b'],
  'A delete tombstone must cancel a queued upsert for the same student');
assert.deepEqual(queued[0].deleteStudentIds, ['student-c', 'student-a'],
  'Existing tombstones and the newly deleted student must both survive queue merge');
assert.equal(queued[0].deleteExpected.find(row => row.student_id === 'student-a').expected_revision, 7,
  'Delete tombstone must retain the exact server revision observed by the user');
assert.equal(helperContext.hasPendingAttendanceDelete('class-a', '1405/09/26', 'student-a'), true);

// Exercise the actual production queue flusher against a mocked RPC and read-back API.
const flushStart = html.indexOf('function finalizePendingAttendanceQueue(');
const flushEnd = html.indexOf('var __dastyarAttendanceFlushPromise', flushStart);
assert.ok(flushStart >= 0 && flushEnd > flushStart, 'Production attendance queue flusher must exist');
const flushSource = html.slice(flushStart, flushEnd);

function makeHarness(deleteSucceeds) {
  const tenantId = '123e4567-e89b-42d3-a456-426614174000';
  const initial = {
    class_id: 'class-a', date: '1405/09/26', rows: [],
    deleteStudentIds: ['student-a'],
    deleteExpected: [{
      id: 'class-a_1405/09/26_student-a', student_id: 'student-a',
      class_id: 'class-a', date: '1405/09/26', expected_revision: 7
    }],
    deleteAll: false, savedAt: 1
  };
  const map = new Map([['dastyar_pending_attendance_v1', JSON.stringify([initial])]]);
  const local = {
    getItem(key) { return map.has(key) ? map.get(key) : null; },
    setItem(key, value) { map.set(String(key), String(value)); },
    removeItem(key) { map.delete(String(key)); }
  };
  const requests = [];
  const cache = { attendance: [{
    tenant_id: tenantId, id: initial.deleteExpected[0].id, student_id: 'student-a',
    class_id: 'class-a', date: '1405/09/26', status: 'unexcused', revision: 7
  }] };
  const window = { SB_URL: 'https://example.supabase.co', DastyarOffline: {
    noteServerProbeSuccess() {}, scheduleRecovery() {}, setLocalOnly() {}
  }};
  const context = {
    window, navigator: { onLine: true }, localStorage: local, cache,
    SB_URL: 'https://example.supabase.co',
    currentSchoolTenantId() { return tenantId; },
    schoolRestHeaders: async extra => Object.assign({ Authorization: 'Bearer test' }, extra || {}),
    attendanceFetchWithTimeout: async (url, options) => context.fetch(url, options),
    attendanceAwaitWithTimeout: async promise => promise,
    isAppOfflineNow: () => false,
    console, toast() {},
    async fetch(url, options) {
      requests.push({ url: String(url), method: options.method, body: options.body || null });
      if (options.method === 'POST') return {
        ok: deleteSucceeds, status: deleteSucceeds ? 200 : 500,
        async text() {
          return deleteSucceeds
            ? JSON.stringify({ ok: true, requested: 1, inserted: 0, applied: [], deleted: [{
                id: initial.deleteExpected[0].id, student_id: 'student-a',
                class_id: 'class-a', date: '1405/09/26'
              }], conflicts: [] })
            : 'delete rejected';
        }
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
assert.equal(successResult.ok, true, 'A server-confirmed revision-checked delete must complete the queue item');
assert.equal(successResult.left, 0, 'Confirmed delete tombstone must be removed from queue');
assert.equal(JSON.parse(success.local.getItem('dastyar_pending_attendance_v1')).length, 0,
  'Delete tombstone may be cleared only after independent GET confirms absence');
assert.equal(success.cache.attendance.length, 0, 'Confirmed deleted row must be removed from local cache');
assert.equal(success.requests.length, 2, 'RPC delete must be followed by an independent read-back');
assert.equal(success.requests[0].method, 'POST');
assert.ok(success.requests[0].url.endsWith('/rest/v1/rpc/r18_apply_attendance_batch'),
  'Delete must use the atomic revision-checked RPC');
const deletePayload = JSON.parse(success.requests[0].body);
assert.equal(deletePayload.p_tenant_id, '123e4567-e89b-42d3-a456-426614174000');
assert.equal(deletePayload.p_deletes[0].expected_revision, 7,
  'Server delete must use the exact base revision captured in the queue');
assert.deepEqual(deletePayload.p_rows, []);
assert.equal(success.requests[1].method, 'GET', 'Independent server read-back must follow the RPC');

const failure = makeHarness(false);
const failureResult = await failure.context.flushPendingAttendanceToServer();
assert.equal(failureResult.ok, false, 'A rejected server RPC delete must not be reported as success');
assert.equal(failureResult.left, 1, 'Failed delete tombstone must remain pending');
assert.equal(JSON.parse(failure.local.getItem('dastyar_pending_attendance_v1')).length, 1,
  'Failed server deletion must preserve the local retry queue');
assert.equal(failure.requests.length, 1, 'Read-back must not run after a rejected RPC');

console.log('Offline attendance deletes are revision-checked, read-back verified, and retained on failure.');
