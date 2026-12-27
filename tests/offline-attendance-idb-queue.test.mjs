import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const html = fs.readFileSync('index.html', 'utf8');
const key = 'dastyar_pending_attendance_v1';

function loadMergeHelper() {
  const start = html.indexOf('function attendanceQueueGroupKey(item)');
  const end = html.indexOf('function readAttendanceQueueSnapshot()', start);
  assert.ok(start >= 0 && end > start, 'IndexedDB attendance queue merge helper must exist');
  const context = { Date, Object, Array, String, Number, JSON, Promise, clone: value => value == null ? value : JSON.parse(JSON.stringify(value)) };
  vm.createContext(context);
  vm.runInContext(html.slice(start, end) + '\nthis.mergeAttendanceQueueSnapshots=mergeAttendanceQueueSnapshots;', context);
  return context.mergeAttendanceQueueSnapshots;
}

test('attendance queue uses a separate school-namespaced IndexedDB database and keeps the legacy journal', () => {
  assert.match(html, /ATTENDANCE_DB_NAME='dastyar_attendance_queue_db'/);
  assert.match(html, /ATTENDANCE_DB_VERSION=1/);
  assert.match(html, /createObjectStore\(ATTENDANCE_QUEUE_STORE,\{keyPath:'id'\}\)/);
  assert.match(html, /window\.DASTYAR_CONFIG = window\.DASTYAR_SCHOOL_CONFIG_API\.activate\(\);[\s\S]*?installDastyarAttendanceQueueBridge/);
  assert.match(html, /window\.DastyarAttendanceQueue\.ready\(\)/);
  assert.doesNotMatch(html, /removeItem\(['"]dastyar_pending_attendance_v1/);
  assert.match(html, /window\.DastyarAttendanceQueue&&typeof window\.DastyarAttendanceQueue\.read==='function'\?await window\.DastyarAttendanceQueue\.read\(\)/);
});

test('queue merge preserves another tab group, rejects stale overwrite, and applies only observed deletions', () => {
  const merge = loadMergeHelper();
  const newer = { class_id: 'class-a', date: 'day', savedAt: 200, rows: [{ student_id: 's1', status: 'late' }] };
  const other = { class_id: 'class-b', date: 'day', savedAt: 150, rows: [{ student_id: 's2', status: 'present' }] };
  const stale = { class_id: 'class-a', date: 'day', savedAt: 100, rows: [{ student_id: 's1', status: 'present' }] };
  let result = merge([newer, other], [stale], [stale]);
  assert.deepEqual(JSON.parse(JSON.stringify(result)), [other, newer],
    'a stale tab write must not overwrite a newer queue item or erase a group it never observed');

  result = merge([newer], [], [{ ...newer, savedAt: 100 }]);
  assert.deepEqual(JSON.parse(JSON.stringify(result)), [newer],
    'a stale deletion must not erase a newer edit');

  result = merge([newer], [], [newer]);
  assert.deepEqual(JSON.parse(JSON.stringify(result)), [],
    'a deletion may remove the exact queue snapshot it observed');

  const sameTick = { ...newer, savedAt: 200, rows: [{ student_id: 's1', status: 'absent' }] };
  result = merge([newer], [sameTick], [newer]);
  assert.equal(result[0].rows[0].status, 'absent',
    'a caller that marks an edit with a non-older savedAt can replace the prior snapshot');
});

test('bridge migrates legacy queue with read-back verification and mirrors subsequent writes to IndexedDB', async () => {
  const merge = loadMergeHelper();
  const start = html.indexOf('(function installDastyarAttendanceQueueBridge(){');
  const end = html.indexOf('})();', start) + 4;
  assert.ok(start >= 0 && end > start, 'attendance queue bridge must exist');
  const bridge = html.slice(start, end);

  class Storage {
    constructor(seed = {}) { this.map = new Map(Object.entries(seed)); }
    getItem(name) { return this.map.has(String(name)) ? this.map.get(String(name)) : null; }
    setItem(name, value) { this.map.set(String(name), String(value)); }
    removeItem(name) { this.map.delete(String(name)); }
  }
  const legacy = [{ class_id: 'class-a', date: 'day', savedAt: 10, rows: [{ student_id: 's1', status: 'present' }], deleteStudentIds: [] }];
  const storage = new Storage({ [key]: JSON.stringify(legacy) });
  let record = null;
  const api = {
    async read() { return record ? { queue: JSON.parse(JSON.stringify(record)) } : null; },
    async write(incoming, previous) {
      record = merge(record || [], incoming, previous || []);
      return JSON.parse(JSON.stringify(record));
    }
  };
  const window = { localStorage: storage, __dastyarAttendanceQueueIDB: api, console };
  const context = { window, console, Promise, Date, JSON, Object, Array, String, Number };
  vm.createContext(context);
  vm.runInContext(bridge, context);
  assert.equal(await window.DastyarAttendanceQueue.ready(), true);
  assert.deepEqual(JSON.parse(JSON.stringify(record)), legacy,
    'legacy queue must be copied into IndexedDB and independently read back');
  assert.equal(storage.getItem(key), JSON.stringify(legacy),
    'legacy localStorage journal must remain available for synchronous legacy readers');

  const changed = [{ ...legacy[0], savedAt: 11, rows: [{ student_id: 's1', status: 'late' }] }];
  storage.setItem(key, JSON.stringify(changed));
  assert.equal(await window.DastyarAttendanceQueue.flushWrites(), true);
  assert.deepEqual(JSON.parse(JSON.stringify(record)), changed,
    'a normal legacy setItem write must be mirrored to IndexedDB');
  assert.deepEqual(JSON.parse(JSON.stringify(await window.DastyarAttendanceQueue.read())), changed,
    'the queue read API must return the verified IndexedDB snapshot');

  const empty = [];
  storage.setItem(key, JSON.stringify(empty));
  assert.equal(await window.DastyarAttendanceQueue.flushWrites(), true);
  assert.deepEqual(JSON.parse(JSON.stringify(record)), [],
    'a server-confirmed queue removal must be reflected in IndexedDB');
});

test('IndexedDB failure leaves the local queue readable and does not erase the legacy copy', async () => {
  const start = html.indexOf('(function installDastyarAttendanceQueueBridge(){');
  const end = html.indexOf('})();', start) + 4;
  const bridge = html.slice(start, end);
  class Storage {
    constructor(seed = {}) { this.map = new Map(Object.entries(seed)); }
    getItem(name) { return this.map.has(String(name)) ? this.map.get(String(name)) : null; }
    setItem(name, value) { this.map.set(String(name), String(value)); }
    removeItem(name) { this.map.delete(String(name)); }
  }
  const legacy = [{ class_id: 'class-a', date: 'day', savedAt: 1, rows: [{ student_id: 's1' }] }];
  const storage = new Storage({ [key]: JSON.stringify(legacy) });
  const api = { async read() { throw new Error('simulated IndexedDB unavailable'); }, async write() { throw new Error('simulated IndexedDB unavailable'); } };
  const window = { localStorage: storage, __dastyarAttendanceQueueIDB: api, console: { warn() {} } };
  const context = { window, console, Promise, Date, JSON, Object, Array, String, Number };
  vm.createContext(context);
  vm.runInContext(bridge, context);
  assert.equal(await window.DastyarAttendanceQueue.ready(), false);
  assert.deepEqual(JSON.parse(JSON.stringify(await window.DastyarAttendanceQueue.read())), legacy);
  assert.equal(storage.getItem(key), JSON.stringify(legacy),
    'failed migration must preserve the original localStorage queue byte-for-byte');
});
