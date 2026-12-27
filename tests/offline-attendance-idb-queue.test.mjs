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

  const sameTick = { ...newer, savedAt: 201, rows: [{ student_id: 's1', status: 'absent' }] };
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

test('real IndexedDB queue read/write helpers commit one snapshot transactionally', async () => {
  const start = html.indexOf('function openAttendanceQueueDB()');
  const end = html.indexOf('function putQueue(item)', start);
  assert.ok(start >= 0 && end > start, 'production IndexedDB queue functions must exist');
  const source = html.slice(start, end);

  class FakeDatabase {
    constructor() {
      this.stores = new Map();
      this.objectStoreNames = { contains: name => this.stores.has(name) };
    }
    createObjectStore(name) {
      this.stores.set(name, new Map());
      return {};
    }
    transaction(name) {
      const database = this;
      let pending = 0, completed = false;
      const tx = {
        oncomplete: null, onerror: null, onabort: null, error: null,
        schedule(work) {
          pending++;
          Promise.resolve().then(() => {
            try { work(); }
            catch (error) { tx.error = error; if (tx.onerror) tx.onerror(); }
            pending--;
            if (pending === 0) Promise.resolve().then(() => {
              if (pending === 0 && !completed) { completed = true; if (tx.oncomplete) tx.oncomplete(); }
            });
          });
        },
        objectStore(storeName) {
          const map = database.stores.get(storeName);
          return {
            get(key) {
              const req = {};
              tx.schedule(() => { req.result = map.get(key); if (req.onsuccess) req.onsuccess(); });
              return req;
            },
            put(value) {
              const req = {};
              tx.schedule(() => { map.set(value.id, JSON.parse(JSON.stringify(value))); if (req.onsuccess) req.onsuccess(); });
              return req;
            }
          };
        }
      };
      return tx;
    }
  }
  const db = new FakeDatabase();
  const indexedDB = {
    open(name, version) {
      assert.equal(name, 'dastyar_attendance_queue_db');
      assert.equal(version, 1);
      const req = {};
      Promise.resolve().then(() => {
        req.result = db;
        if (!db.objectStoreNames.contains('queue') && req.onupgradeneeded) req.onupgradeneeded();
        if (req.onsuccess) req.onsuccess();
      });
      return req;
    }
  };
  const context = {
    global: { indexedDB },
    ATTENDANCE_DB_NAME: 'dastyar_attendance_queue_db',
    ATTENDANCE_DB_VERSION: 1,
    ATTENDANCE_QUEUE_STORE: 'queue',
    attendanceDbPromise: null,
    clone: value => value == null ? value : JSON.parse(JSON.stringify(value)),
    Date, Promise, Object, Array, String, Number, JSON
  };
  vm.createContext(context);
  vm.runInContext(source + '\nthis.readAttendanceQueueSnapshot=readAttendanceQueueSnapshot;this.writeAttendanceQueueSnapshot=writeAttendanceQueueSnapshot;', context);

  const first = [{ class_id: 'class-a', date: 'day', savedAt: 10, rows: [{ student_id: 's1', status: 'present' }] }];
  await context.writeAttendanceQueueSnapshot(first, []);
  let stored = await context.readAttendanceQueueSnapshot();
  assert.deepEqual(JSON.parse(JSON.stringify(stored.queue)), first);

  const changed = [{ ...first[0], savedAt: 11, rows: [{ student_id: 's1', status: 'late' }] }];
  await context.writeAttendanceQueueSnapshot(changed, first);
  stored = await context.readAttendanceQueueSnapshot();
  assert.deepEqual(JSON.parse(JSON.stringify(stored.queue)), changed);

  await context.writeAttendanceQueueSnapshot([], changed);
  stored = await context.readAttendanceQueueSnapshot();
  assert.deepEqual(JSON.parse(JSON.stringify(stored.queue)), [],
    'transactional removal must persist the confirmed empty queue');
});

test('two offline tabs editing different students in the same class/date merge both queue rows', () => {
  const merge = loadMergeHelper();
  const base = [{ class_id: 'class-a', date: 'day', savedAt: 10, rows: [], deleteStudentIds: [], deleteExpected: [] }];
  const tabA = [{ ...base[0], savedAt: 11, rows: [{ student_id: 's1', status: 'present' }] }];
  const tabB = [{ ...base[0], savedAt: 12, rows: [{ student_id: 's2', status: 'absent' }] }];
  const afterA = merge(base, tabA, base);
  const afterB = merge(afterA, tabB, base);
  assert.deepEqual(
    JSON.parse(JSON.stringify(afterB[0].rows.map(row => [row.student_id, row.status]).sort())),
    [['s1', 'present'], ['s2', 'absent']],
    'a stale tab snapshot must not erase a different student operation in the same class/date group'
  );
  assert.equal(!!afterB[0].conflict, false,
    'independent student edits should merge without a conflict');
});

test('same-student concurrent tab edits preserve the committed queue intent and retain the other intent as a conflict', () => {
  const merge = loadMergeHelper();
  const base = [{ class_id: 'class-a', date: 'day', savedAt: 10, rows: [{ student_id: 's1', status: 'present' }], deleteStudentIds: [] }];
  const tabA = [{ ...base[0], savedAt: 11, rows: [{ student_id: 's1', status: 'late' }] }];
  const tabB = [{ ...base[0], savedAt: 12, rows: [{ student_id: 's1', status: 'absent' }] }];
  const afterA = merge(base, tabA, base);
  const afterB = merge(afterA, tabB, base);
  assert.equal(afterB[0].rows[0].status, 'late',
    'the second stale tab must not silently overwrite the first tab intent');
  assert.equal(afterB[0].conflict, true);
  assert.equal(afterB[0].conflictDetails[0].student_id, 's1');
  assert.equal(afterB[0].conflictDetails[0].local_intent.row.status, 'absent',
    'the attempted conflicting local value must remain recoverable');
});

test('a confirmed queue removal cannot erase another tab newer edit for the same student', () => {
  const merge = loadMergeHelper();
  const base = [{ class_id: 'class-a', date: 'day', savedAt: 10, rows: [{ student_id: 's1', status: 'present' }, { student_id: 's2', status: 'present' }], deleteStudentIds: [] }];
  const otherTab = [{ ...base[0], savedAt: 11, rows: [{ student_id: 's1', status: 'present' }, { student_id: 's2', status: 'late' }] }];
  const current = merge(base, otherTab, base);
  const confirmedRemoval = [{ ...base[0], savedAt: 12, rows: [{ student_id: 's1', status: 'late' }], deleteStudentIds: [] }];
  const result = merge(current, confirmedRemoval, base);
  assert.deepEqual(
    JSON.parse(JSON.stringify(result[0].rows.map(row => [row.student_id, row.status]).sort())),
    [['s1', 'late'], ['s2', 'late']],
    'the newer s2 intent must remain while the observed s1 operation is reconciled'
  );
  assert.equal(result[0].conflict, true,
    'a removal racing with a newer same-student operation must be surfaced, not silently applied');
});

test('explicitly resaving one student resolves only that student conflict', () => {
  const merge = loadMergeHelper();
  const conflicted = [{
    class_id: 'class-a', date: 'day', savedAt: 12, conflict: true,
    rows: [{ student_id: 's1', status: 'late' }, { student_id: 's2', status: 'present' }],
    deleteStudentIds: [],
    conflictDetails: [
      { student_id: 's1', operation: 'local-tab-conflict' },
      { student_id: 's2', operation: 'server-conflict' }
    ]
  }];
  const resolvedOne = [{
    class_id: 'class-a', date: 'day', savedAt: 13, conflict: false,
    rows: [{ student_id: 's1', status: 'excused' }, { student_id: 's2', status: 'present' }],
    deleteStudentIds: []
  }];
  const result = merge(conflicted, resolvedOne, conflicted);
  assert.equal(result[0].conflict, true,
    'resolving one student must not clear a different unresolved conflict');
  assert.deepEqual(JSON.parse(JSON.stringify(result[0].conflictDetails.map(item => item.student_id))), ['s2']);
  const resolvedTwo = [{
    ...result[0], savedAt: 14, conflict: false,
    rows: [{ student_id: 's1', status: 'excused' }, { student_id: 's2', status: 'late' }]
  }];
  const final = merge(result, resolvedTwo, result);
  assert.equal(!!final[0].conflict, false);
  assert.equal(final[0].conflictDetails, undefined);
});

test('two isolated browser tabs sharing IndexedDB retain independent student writes', async () => {
  const merge = loadMergeHelper();
  const start = html.indexOf('(function installDastyarAttendanceQueueBridge(){');
  const end = html.indexOf('})();', start) + 4;
  const bridge = html.slice(start, end);
  let record = null;
  const api = {
    async read() { return record ? { queue: JSON.parse(JSON.stringify(record)) } : null; },
    async write(incoming, previous) {
      record = merge(record || [], incoming, previous || []);
      return JSON.parse(JSON.stringify(record));
    }
  };
  function makeTabStorage(shared) {
    return class TabStorage {
      constructor(seed = {}) {
        this.map = shared || new Map();
        Object.entries(seed).forEach(([name, value]) => { if (!this.map.has(name)) this.map.set(name, value); });
      }
      getItem(name) { return this.map.has(String(name)) ? this.map.get(String(name)) : null; }
      setItem(name, value) { this.map.set(String(name), String(value)); }
      removeItem(name) { this.map.delete(String(name)); }
    };
  }
  async function createTab(StorageClass, initial) {
    const storage = new StorageClass({ [key]: JSON.stringify(initial) });
    const window = { localStorage: storage, __dastyarAttendanceQueueIDB: api, console: { warn() {} } };
    const context = { window, console, Promise, Date, JSON, Object, Array, String, Number };
    vm.createContext(context);
    vm.runInContext(bridge, context);
    assert.equal(await window.DastyarAttendanceQueue.ready(), true);
    return { window, storage };
  }
  const base = [{ class_id: 'class-a', date: 'day', savedAt: 10, rows: [{ student_id: 's0', status: 'present' }], deleteStudentIds: [] }];
  const sharedLocalStorage = new Map();
  const tabA = await createTab(makeTabStorage(sharedLocalStorage), base);
  const tabB = await createTab(makeTabStorage(sharedLocalStorage), base);
  const observedA = JSON.parse(tabA.storage.getItem(key));
  const observedB = JSON.parse(tabB.storage.getItem(key));
  tabA.storage.setItem(key, JSON.stringify([{ ...observedA[0], savedAt: 11, rows: [{ student_id: 's0', status: 'present' }, { student_id: 's1', status: 'present' }] }]));
  tabB.storage.setItem(key, JSON.stringify([{ ...observedB[0], savedAt: 12, rows: [{ student_id: 's0', status: 'present' }, { student_id: 's2', status: 'late' }] }]));
  await Promise.all([
    tabA.window.DastyarAttendanceQueue.flushWrites(),
    tabB.window.DastyarAttendanceQueue.flushWrites()
  ]);
  const mirroredQueue = JSON.parse(tabA.storage.getItem(key));
  assert.deepEqual(
    JSON.parse(JSON.stringify(mirroredQueue[0].rows.map(row => [row.student_id, row.status]).sort())),
    [['s0', 'present'], ['s1', 'present'], ['s2', 'late']],
    'the synchronous compatibility journal must converge to the latest IndexedDB snapshot'
  );
  const finalQueue = await tabA.window.DastyarAttendanceQueue.read();
  assert.deepEqual(
    JSON.parse(JSON.stringify(finalQueue[0].rows.map(row => [row.student_id, row.status]).sort())),
    [['s0', 'present'], ['s1', 'present'], ['s2', 'late']]
  );
});

test('attendance queue resolution removes only the matching student conflict detail', () => {
  assert.match(html, /remainingDetails=\(Array\.isArray\(item\.conflictDetails\)\?item\.conflictDetails:\[\]\)\.filter\(function\(detail\)\{return !detail\|\|String\(detail\.student_id\)!==sid;\}\)/);
  assert.match(html, /incomingIds=new Set\(incomingDetails\.map/);
});

test('confirmed removal of the last observed student does not erase another tab new student row', () => {
  const merge = loadMergeHelper();
  const base = [{ class_id: 'class-a', date: 'day', savedAt: 10, rows: [{ student_id: 's1', status: 'present' }], deleteStudentIds: [] }];
  const otherTab = [{ ...base[0], savedAt: 11, rows: [{ student_id: 's1', status: 'present' }, { student_id: 's2', status: 'late' }] }];
  const current = merge(base, otherTab, base);
  const confirmedRemoval = [{
    class_id: 'class-a', date: 'day', savedAt: 12, rows: [], deleteStudentIds: [],
    resolvedStudentIds: ['s1']
  }];
  const result = merge(current, confirmedRemoval, base);
  assert.deepEqual(
    JSON.parse(JSON.stringify(result[0].rows.map(row => [row.student_id, row.status]))),
    [['s2', 'late']],
    'the confirmed s1 removal should be applied without erasing the concurrent s2 addition'
  );
  assert.equal(!!result[0].conflict, false);
});

test('confirmed removal racing with a newer same-student edit becomes a conflict', () => {
  const merge = loadMergeHelper();
  const base = [{ class_id: 'class-a', date: 'day', savedAt: 10, rows: [{ student_id: 's1', status: 'present' }], deleteStudentIds: [] }];
  const newer = [{ ...base[0], savedAt: 11, rows: [{ student_id: 's1', status: 'late' }] }];
  const current = merge(base, newer, base);
  const confirmedRemoval = [{
    class_id: 'class-a', date: 'day', savedAt: 12, rows: [], deleteStudentIds: [],
    resolvedStudentIds: ['s1']
  }];
  const result = merge(current, confirmedRemoval, base);
  assert.equal(result[0].rows[0].status, 'late');
  assert.equal(result[0].conflict, true);
  assert.equal(result[0].conflictDetails[0].student_id, 's1');
});
