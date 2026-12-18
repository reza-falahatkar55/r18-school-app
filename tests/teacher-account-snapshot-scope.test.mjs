import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const start = html.indexOf('function r18SnapshotAccountScope(activeUser)');
const end = html.indexOf('async function restoreOfflineSnapshot()', start);
assert.notEqual(start, -1, 'account snapshot scope helper must exist');
assert.ok(end > start, 'account snapshot helpers must end before offline restore');
const source = html.slice(start, end);
new vm.Script(source, { filename: 'teacher-account-snapshot-scope.js' });

const context = {
  window: { DASTYAR_CONFIG: { school: { tenantId: 'tenant-a' } }, user: null },
  encodeURIComponent, String
};
vm.createContext(context);
vm.runInContext(source, context);

const teacherA = { role: 'teacher', tenant_id: 'tenant-a', account_id: 'account-a', username: 'teacher-a' };
const teacherB = { role: 'teacher', tenant_id: 'tenant-a', account_id: 'account-b', username: 'teacher-b' };
const teacherOtherSchool = { role: 'teacher', tenant_id: 'tenant-b', account_id: 'account-a', username: 'teacher-a' };
assert.notEqual(context.r18CurrentSchoolSnapshotLocalKey(teacherA), context.r18CurrentSchoolSnapshotLocalKey(teacherB));
assert.notEqual(context.r18CurrentSchoolSnapshotLocalKey(teacherA), context.r18CurrentSchoolSnapshotLocalKey(teacherOtherSchool));
assert.notEqual(context.r18CurrentSchoolSnapshotStoreKey(teacherA), context.r18CurrentSchoolSnapshotStoreKey(teacherB));
assert.notEqual(context.r18CurrentSchoolSnapshotStoreKey(teacherA), context.r18CurrentSchoolSnapshotStoreKey(teacherOtherSchool));
assert.equal(context.r18CurrentSchoolSnapshotLocalKey({ role: 'admin', tenant_id: 'tenant-a' }), 'dastyar_school_snapshot_v1');
assert.equal(context.r18CurrentSchoolSnapshotStoreKey({ role: 'admin', tenant_id: 'tenant-a' }), '__dastyar_full_snapshot__');
assert.equal(context.r18CurrentSchoolSnapshotLocalKey(), 'dastyar_school_snapshot_v1');
assert.equal(context.r18CurrentSchoolSnapshotStoreKey(), '__dastyar_full_snapshot__');
console.log('Teacher local snapshots are separated by tenant and account; manager snapshot compatibility is preserved.');
