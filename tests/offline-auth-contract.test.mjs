import fs from 'node:fs';
import vm from 'node:vm';
import { webcrypto } from 'node:crypto';

const html = fs.readFileSync('index.html', 'utf8');
const marker = 'async function r18OfflineAuthDeviceId';
const at = html.indexOf(marker);
if (at < 0) throw new Error('Offline credential helper is missing');
const open = html.lastIndexOf('<script', at);
const tagEnd = html.indexOf('>', open);
const close = html.indexOf('</script>', at);
if (open < 0 || tagEnd < 0 || close < 0) throw new Error('Could not isolate offline-auth script');
const script = html.slice(tagEnd + 1, close);
new vm.Script(script, { filename: 'index-offline-auth.js' });

for (const token of [
  'async function r18SaveOfflineCredential',
  'async function r18VerifyOfflineCredential',
  'PBKDF2',
  'iterations:210000',
  'hash:\'SHA-256\'',
  'verifier:verifier',
  'expiresAt:Date.now()+14*24*60*60*1000',
  'r18_offline_device_id_v1',
  'r18_offline_auth_v1',
  'dastyar_school_snapshot_v1',
  'if(username&&password&&!navigator.onLine)',
  'if(username&&password&&navigator.onLine)',
  'r18SaveOfflineCredential(username,password,metadata,expectedTenantId,expectedTenantKey,loginRole)',
  'r18VerifyOfflineCredential(username,password,expectedTenantId,expectedTenantKey,loginRole)'
]) {
  if (!html.includes(token)) throw new Error('Missing offline-auth contract: ' + token);
}
if (/localStorage\.setItem\([^,]+,\s*JSON\.stringify\([^)]*password\s*[:=]/i.test(script)) {
  throw new Error('Raw password appears to be persisted in browser storage');
}
const helperStart = script.indexOf('async function r18OfflineAuthDeviceId');
const helperEnd = script.indexOf('async function doLogin', helperStart);
if (helperStart < 0 || helperEnd < 0) throw new Error('Could not isolate offline credential helpers');
const helperSource = script.slice(helperStart, helperEnd);
const storage = new Map();
const localStorage = {
  getItem(key) { return storage.has(key) ? storage.get(key) : null; },
  setItem(key, value) { storage.set(String(key), String(value)); },
  removeItem(key) { storage.delete(String(key)); }
};
let snapshot = {
  users: [{ username: 'manager-one', role: 'admin' }],
  classes: [{ id: 'class-a' }], students: [], attendance: []
};
const context = {
  window: { crypto: webcrypto, DastyarOffline: { async loadSnapshot() { return snapshot; } } },
  crypto: webcrypto, TextEncoder, Uint8Array, Array, Date, JSON, String, Number,
  Object, Error, Promise, parseInt, console, localStorage
};
vm.createContext(context);
vm.runInContext(helperSource, context, { filename: 'offline-auth-helpers.js' });
const metadata = {
  r18_account_id: 'account-a', tenant_id: 'tenant-a', tenant_key: 'school-a',
  role: 'admin', legacy_user_id: 'user-a', username: 'manager-one',
  full_name: 'School Manager', class_ids: []
};
await context.r18SaveOfflineCredential('manager-one', 'correct horse battery', metadata, 'tenant-a', 'school-a', 'admin');
const valid = await context.r18VerifyOfflineCredential('manager-one', 'correct horse battery', 'tenant-a', 'school-a', 'admin');
if (!valid) throw new Error('Correct offline password was rejected');
if (await context.r18VerifyOfflineCredential('manager-one', 'wrong password', 'tenant-a', 'school-a', 'admin')) throw new Error('Wrong offline password was accepted');
if (await context.r18VerifyOfflineCredential('manager-one', 'correct horse battery', 'tenant-b', 'school-b', 'admin')) throw new Error('Credential crossed a tenant boundary');
if (await context.r18VerifyOfflineCredential('manager-one', 'correct horse battery', 'tenant-a', 'school-a', 'teacher')) throw new Error('Credential crossed a role boundary');
const completeSnapshot = snapshot;
snapshot = { users: completeSnapshot.users, classes: completeSnapshot.classes };
if (await context.r18VerifyOfflineCredential('manager-one', 'correct horse battery', 'tenant-a', 'school-a', 'admin')) throw new Error('Incomplete local baseline was accepted');
snapshot = completeSnapshot;
const persisted = JSON.stringify(JSON.parse(storage.get('r18_offline_auth_v1')));
if (persisted.includes('correct horse battery')) throw new Error('Raw password was persisted');
const expired = JSON.parse(storage.get('r18_offline_auth_v1'));
expired.records[0].expiresAt = Date.now() - 1;
storage.set('r18_offline_auth_v1', JSON.stringify(expired));
if (await context.r18VerifyOfflineCredential('manager-one', 'correct horse battery', 'tenant-a', 'school-a', 'admin')) throw new Error('Expired offline lease was accepted');
snapshot = null;
console.log('Offline password verifier, tenant/role binding, device-profile marker, bounded lease, snapshot requirement, wrong-password rejection, and PBKDF2 behavior verified.');
