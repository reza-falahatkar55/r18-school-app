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

// Logging out must preserve the reusable tenant launch context without marking
// the next app-shell navigation as an OIDC/auth callback that bypasses the worker.
{
  const logoutStart = html.indexOf('async function doLogout(){');
  const logoutEnd = html.indexOf('\nfunction go(p){', logoutStart);
  if (logoutStart < 0 || logoutEnd < 0) throw new Error('Could not isolate logout flow');
  const logout = html.slice(logoutStart, logoutEnd);
  if (!logout.includes("target.searchParams.set('r18_tenant_context','1');")) throw new Error('Logout must preserve the validated tenant context');
  if (logout.includes("target.searchParams.set('r18_auth_return','1');")) throw new Error('Logout must not use the auth-return bypass marker');
  if (!html.includes("params.get('r18_tenant_context')==='1'")) throw new Error('Tenant context marker is not restored before app boot');
}


// A successful password verification must complete the dashboard transition
// in the same login flow, not wait solely for SIGNED_IN.
{
  const verifiedAt = html.indexOf("const verified=await sb.auth.verifyOtp({token_hash:data.token_hash,type:'magiclink'});");
  const blockEnd = html.indexOf("}catch(error){", verifiedAt);
  if (verifiedAt < 0 || blockEnd < 0) throw new Error('Could not isolate direct-login completion flow');
  const flow = html.slice(verifiedAt, blockEnd);
  const required = [
    "window.__r18SessionHandled=false;",
    "window.__r18SessionCompleting=true;",
    "await doLogin();",
    "window.__r18SessionCompleting=false;",
    "if(!window.__r18SessionHandled)",
    "history.replaceState(null,'',cleanUrl.pathname+cleanUrl.search+cleanUrl.hash);"
  ];
  for (const token of required) {
    if (!flow.includes(token)) throw new Error('Missing first-attempt login completion contract: ' + token);
  }
  if (flow.indexOf("await doLogin();") < flow.indexOf("if(passwordInput)passwordInput.value='';")) {
    throw new Error('Password field must be cleared before the verified session is completed');
  }
  if (flow.indexOf("await doLogin();") > flow.indexOf("history.replaceState")) {
    throw new Error('Login URL context must be retained until dashboard completion succeeds');
  }
  if (!html.includes("if(window.__r18SessionHandled||window.__r18SessionCompleting)return;")) {
    throw new Error('SIGNED_IN event must respect the explicit completion lock');
  }
}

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
  'r18VerifyOfflineCredential(username,password,expectedTenantId,expectedTenantKey,loginRole)',
  'current&&current.error',
  "addEventListener('visibilitychange'"
]) {
  if (!html.includes(token)) throw new Error('Missing offline-auth contract: ' + token);
}
if (/localStorage\.setItem\([^,]+,\s*JSON\.stringify\([^)]*password\s*[:=]/i.test(script)) {
  throw new Error('Raw password appears to be persisted in browser storage');
}
const gateOpen = html.indexOf('<script id="r18-offline-reconnect-gate-v1">');
if (gateOpen < 0) throw new Error('Offline reconnect gate is missing');
const gateTagEnd = html.indexOf('>', gateOpen);
const gateClose = html.indexOf('</script>', gateTagEnd);
if (gateTagEnd < 0 || gateClose < 0) throw new Error('Could not isolate offline reconnect gate');
new vm.Script(html.slice(gateTagEnd + 1, gateClose), { filename: 'offline-reconnect-gate.js' });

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
  Object, Error, Promise, parseInt, console, localStorage,
  navigator: { onLine: true },
  DASTYAR_CONFIG: { school: { tenantId: 'tenant-a', id: 'school-a' } },
  withTimeout: async function(promise) { return await promise; },
  globalStatus() {},
  saveRememberedLogin() {},
  user: null,
  r18CurrentSchoolSnapshotStoreKey(activeUser) { return activeUser && activeUser.role === 'teacher' ? '__dastyar_teacher_snapshot__' + String(activeUser.r18_account_id || activeUser.account_id || activeUser.username) : '__dastyar_full_snapshot__'; },
  r18CurrentSchoolSnapshotLocalKey(activeUser) { return activeUser && activeUser.role === 'teacher' ? 'dastyar_teacher_snapshot_v1_' + String(activeUser.r18_account_id || activeUser.account_id || activeUser.username) : 'dastyar_school_snapshot_v1'; },
  document: {
    body: { classList: { add() {}, remove() {} } },
    getElementById() { return { classList: { add() {}, remove() {} }, textContent: '' }; }
  },
  sb: {
    auth: {
      async getSession() {
        return { data: { session: {
          access_token: 'valid-access-token',
          expires_at: Math.floor(Date.now() / 1000) + 3600,
          user: { app_metadata: {
            r18_account_id: 'account-a', tenant_id: 'tenant-a', tenant_key: 'school-a',
            role: 'admin', legacy_user_id: 'user-a', username: 'manager-one',
            full_name: 'School Manager', class_ids: []
          } }
        } } };
      },
      async refreshSession() { return { data: { session: null }, error: null }; },
      async signOut() { return { error: null }; }
    },
    async rpc() {
      return { data: {
        user_record_id: 'user-a', username: 'manager-one', full_name: 'School Manager',
        app_role: 'admin', tenant_id: 'tenant-a', class_ids: []
      }, error: null };
    }
  }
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
const tenantBMetadata = {
  r18_account_id: 'account-b', tenant_id: 'tenant-b', tenant_key: 'school-b',
  role: 'admin', legacy_user_id: 'user-b', username: 'manager-one',
  full_name: 'School Manager B', class_ids: []
};
await context.r18SaveOfflineCredential('manager-one', 'school b password', tenantBMetadata, 'tenant-b', 'school-b', 'admin');
if (await context.r18VerifyOfflineCredential('manager-one', 'correct horse battery', 'tenant-a', 'school-a', 'admin') === null) throw new Error('Saving the same username in another school removed the first school credential');
if (await context.r18VerifyOfflineCredential('manager-one', 'school b password', 'tenant-b', 'school-b', 'admin') === null) throw new Error('Second school credential was not retained');
if (await context.r18VerifyOfflineCredential('manager-one', 'correct horse battery', 'tenant-b', 'school-b', 'admin')) throw new Error('First school password was accepted in the second school');
context.r18RemoveOfflineCredential('manager-one', 'admin', 'tenant-a', 'school-a');
if (await context.r18VerifyOfflineCredential('manager-one', 'correct horse battery', 'tenant-a', 'school-a', 'admin')) throw new Error('School A credential removal did not work');
if (await context.r18VerifyOfflineCredential('manager-one', 'school b password', 'tenant-b', 'school-b', 'admin') === null) throw new Error('Removing School A credential also removed School B credential');
await context.r18SaveOfflineCredential('manager-one', 'correct horse battery', metadata, 'tenant-a', 'school-a', 'admin');
if (await context.r18VerifyOfflineCredential('manager-one', 'correct horse battery', 'tenant-b', 'school-b', 'admin')) throw new Error('Credential crossed a tenant boundary');
if (await context.r18VerifyOfflineCredential('manager-one', 'correct horse battery', 'tenant-a', 'school-a', 'teacher')) throw new Error('Credential crossed a role boundary');
const completeSnapshot = snapshot;
snapshot = { users: completeSnapshot.users, classes: completeSnapshot.classes };
if (await context.r18VerifyOfflineCredential('manager-one', 'correct horse battery', 'tenant-a', 'school-a', 'admin')) throw new Error('Incomplete local baseline was accepted');
snapshot = completeSnapshot;
const persisted = JSON.stringify(JSON.parse(storage.get('r18_offline_auth_v1')));
if (persisted.includes('correct horse battery')) throw new Error('Raw password was persisted');
const expired = JSON.parse(storage.get('r18_offline_auth_v1'));
const expiredRecord = expired.records.find(row => row.tenantId === 'tenant-a' && row.tenantKey === 'school-a');
if (!expiredRecord) throw new Error('School A credential missing before lease-expiry test');
expiredRecord.expiresAt = Date.now() - 1;
storage.set('r18_offline_auth_v1', JSON.stringify(expired));
if (await context.r18VerifyOfflineCredential('manager-one', 'correct horse battery', 'tenant-a', 'school-a', 'admin')) throw new Error('Expired offline lease was accepted');
snapshot = null;
context.window.__r18OfflineSessionActive = true;
context.window.__r18OfflineReconnectValidated = false;
context.window.__r18OfflineUsername = 'manager-one';
context.window.__r18OfflineRole = 'admin';
if (!(await context.r18ValidateOfflineSessionOnReconnect())) throw new Error('Valid server revalidation was rejected');
if (context.window.__r18OfflineSessionActive || !context.window.__r18OfflineReconnectValidated) throw new Error('Valid reconnect did not release the offline sync gate');
context.window.__r18OfflineSessionActive = true;
context.window.__r18OfflineReconnectValidated = false;
context.sb.rpc = async function() { throw new Error('Failed to fetch'); };
if (await context.r18ValidateOfflineSessionOnReconnect()) throw new Error('Transient server outage was treated as successful validation');
if (!context.window.__r18OfflineSessionActive || context.window.__r18OfflineReconnectValidated) throw new Error('Transient server outage incorrectly released the offline sync gate');
await context.r18SaveOfflineCredential('manager-one', 'correct horse battery', metadata, 'tenant-a', 'school-a', 'admin');
context.window.__r18OfflineTenantId = 'tenant-a';
context.window.__r18OfflineTenantKey = 'school-a';
context.window.__r18OfflineSessionActive = true;
context.window.__r18OfflineReconnectValidated = false;
context.sb.rpc = async function() { return { data: null, error: { code: '42501', message: 'permission denied' } }; };
if (await context.r18ValidateOfflineSessionOnReconnect()) throw new Error('Revoked membership was accepted');
if (context.window.__r18OfflineSessionActive) throw new Error('Revoked membership left offline access active');
const afterRevocation = JSON.parse(storage.get('r18_offline_auth_v1') || 'null');
if (!afterRevocation || !afterRevocation.records.some(row => row.tenantId === 'tenant-b' && row.tenantKey === 'school-b')) throw new Error('Revoking School A also removed School B offline credential');
if (afterRevocation.records.some(row => row.tenantId === 'tenant-a' && row.tenantKey === 'school-a')) throw new Error('Revoked membership left School A offline credential stored');
console.log('Offline password verifier, tenant/role binding, device-profile marker, bounded lease, complete snapshot requirement, reconnect validation, sync-gate behavior, and revoked-membership cleanup verified.');


{
  const cacheMarker = 'async function getSchoolDocumentLocalSource';
  const cacheStart = html.indexOf(cacheMarker);
  const cacheEnd = html.indexOf('var originalLoad=window.loadSchoolDocuments;', cacheStart);
  if (cacheStart < 0 || cacheEnd < 0) throw new Error('Offline school-document cache helper is missing');
  const cacheSource = html.slice(cacheStart, cacheEnd);
  new vm.Script(cacheSource, { filename: 'offline-school-document-cache.js' });
  for (const token of [
    'window.openSchoolDocumentOffline',
    'window.downloadSchoolDocumentOffline',
    'window.printSchoolDocumentOffline',
    'window.sfeOpenSchoolDocumentOffline',
    'local_archive_data_url',
    '15*1024*1024',
    'این فایل قبلاً روی این گوشی ذخیره نشده است'
  ]) {
    if (!cacheSource.includes(token)) throw new Error('Missing offline document-cache contract: ' + token);
  }

  const archive = new Map();
  const schoolCache = { documents: [{
    id: 'doc-1', file_name: 'exam.pdf', file_url: 'https://storage.example/signed/exam.pdf',
    mime_type: 'application/pdf', file_size: 12
  }, {
    id: 'doc-2', file_name: 'never-downloaded.pdf', file_url: 'https://storage.example/signed/other.pdf',
    mime_type: 'application/pdf', file_size: 12
  }] };
  let onlineFetches = 0, downloads = 0, lastToast = '';
  const fileBlob = new Blob(['school-document-content'], { type: 'application/pdf' });
  class FakeFileReader {
    readAsDataURL(blob) {
      blob.arrayBuffer().then(bytes => {
        this.result = 'data:' + (blob.type || 'application/octet-stream') + ';base64,' + Buffer.from(bytes).toString('base64');
        if (this.onload) this.onload();
      }).catch(error => { if (this.onerror) this.onerror(error); });
    }
  }
  const fakeWindow = {
    cache: schoolCache,
    isOffline: false,
    DastyarOffline: { async saveSnapshot() {} },
    dastyarDocumentArchive: { async get(id) { return archive.get(String(id)) || null; } },
    printSchoolDocument(url) { this.lastPrintedUrl = url; },
    openTeacherFileAsWord(id, url) { this.lastEditedUrl = url; },
    sfeOpenFromUrl(url) { this.lastOpenedInEditor = url; }
  };
  const fakeDocument = {
    body: { appendChild() {} },
    createElement() {
      return { click() { downloads++; }, remove() {}, href: '', download: '' };
    }
  };
  const context = {
    window: fakeWindow, cache: schoolCache, navigator: { onLine: true },
    document: fakeDocument, FileReader: FakeFileReader, Blob, Buffer, URL,
    Date, Object, String, Number, Array, Promise, Error, JSON, console,
    setTimeout() {}, toast(message) { lastToast = String(message); },
    put: async row => { archive.set(String(row.id), row); },
    fetch: async url => {
      if (String(url).startsWith('https://')) onlineFetches++;
      return { ok: true, status: 200, async blob() { return fileBlob; } };
    }
  };
  vm.createContext(context);
  vm.runInContext(cacheSource, context, { filename: 'offline-school-document-cache.js' });
  await context.window.downloadSchoolDocumentOffline('doc-1');
  if (onlineFetches !== 1) throw new Error('First document download did not use one remote fetch');
  if (!archive.get('doc-1') || !archive.get('doc-1').local_archive_data_url) throw new Error('Downloaded school document was not saved to the local archive');
  if (!schoolCache.documents[0].local_archive_available || schoolCache.documents[0].local_archive_data_url) throw new Error('Downloaded school document metadata was not cached without duplicating file bytes in the full school snapshot');
  context.navigator.onLine = false;
  context.window.isOffline = true;
  await context.window.downloadSchoolDocumentOffline('doc-1');
  if (onlineFetches !== 1) throw new Error('Cached document attempted a remote fetch while offline');
  if (downloads !== 2) throw new Error('Cached document could not be downloaded again while offline');
  await context.window.downloadSchoolDocumentOffline('doc-2');
  if (!lastToast.includes('این فایل قبلاً روی این گوشی ذخیره نشده است')) throw new Error('Uncached remote document did not show the correct offline limitation');
  if (onlineFetches !== 1) throw new Error('Uncached document attempted a remote fetch while offline');
}


{
  const sw = fs.readFileSync('sw.js', 'utf8');
  if (!sw.includes('var DASTYAR_NATIVE_IDB_OPEN = self.indexedDB && self.indexedDB.open.bind(self.indexedDB);')) {
    throw new Error('Service worker must retain native IndexedDB before the shared config runtime wraps it');
  }
  if (!/var CACHE = CACHE_PREFIX [+] 'v[0-9]+';/.test(sw)) throw new Error('Service worker must declare a versioned school cache');
  if (!sw.includes('self.navigator.onLine === false') || !sw.includes('getCachedShellOrUnavailable(shellPageKey)')) throw new Error('Offline app-shell navigation must use the school cache immediately when offline');
  const start = sw.indexOf('function openSharedInboxDB(tenantKey)');
  const end = sw.indexOf('async function handleSharedInboxPost', start);
  if (start < 0 || end < 0) throw new Error('Tenant-scoped service-worker inbox helper is missing');
  const inboxSource = sw.slice(start, end);
  new vm.Script(inboxSource, { filename: 'service-worker-tenant-inbox.js' });
  const opened = [];
  const workerContext = {
    DASTYAR_NATIVE_IDB_OPEN(name) {
      opened.push(String(name));
      const request = {};
      queueMicrotask(() => {
        request.result = { objectStoreNames: { contains() { return true; } }, close() {} };
        if (request.onsuccess) request.onsuccess();
      });
      return request;
    },
    Promise, Error, String, RegExp, queueMicrotask
  };
  vm.createContext(workerContext);
  vm.runInContext(inboxSource, workerContext, { filename: 'service-worker-tenant-inbox.js' });
  await workerContext.openSharedInboxDB('school-a');
  await workerContext.openSharedInboxDB('school-b');
  if (opened[0] !== 'dastyar-school-a--dastyar_shared_inbox_pending' ||
      opened[1] !== 'dastyar-school-b--dastyar_shared_inbox_pending') {
    throw new Error('Service-worker shared inbox did not use independent school database names');
  }
  let invalidRejected = false;
  try { await workerContext.openSharedInboxDB('../school-a'); } catch (_) { invalidRejected = true; }
  if (!invalidRejected) throw new Error('Invalid school key was accepted by the shared inbox');
  if (!sw.includes("var tenantKey = String(requestUrl.searchParams.get('school') || '').trim().toLowerCase();") ||
      !sw.includes('tenantKey: tenantKey,')) {
    throw new Error('Shared-inbox POST must bind every item to the validated school key');
  }
}


{
  const runtime = fs.readFileSync('master-package/runtime/school-config-runtime.js', 'utf8');
  for (const token of ['function installIndexedDBNamespace', 'function installWebStorageNamespace',
    'function scopedName', 'Cannot access browser storage already namespaced to another school']) {
    if (!runtime.includes(token)) throw new Error('Tenant storage namespace guard is missing: ' + token);
  }
  if (!html.includes('config.storage.namespace=context.tenantKey;') ||
      !html.includes('config.school.tenantId=context.tenantId;config.school.id=context.tenantKey;')) {
    throw new Error('Active tenant context is not applied before school storage is activated');
  }
  if (!html.includes('window.dastyarDocumentArchive={put:put,all:all,get:get,delete:del};')) {
    throw new Error('Local school-document archive does not expose direct per-ID lookup');
  }
  const uploadStart = html.indexOf('async function uploadSchoolDocument()');
  const uploadEnd = html.indexOf('var __dastyarDocumentsRealtimeChannel', uploadStart);
  if (uploadStart < 0 || uploadEnd < 0) throw new Error('School document upload flow could not be isolated');
  const uploadSource = html.slice(uploadStart, uploadEnd);
  for (const token of ['for(let fi=0; fi<files.length; fi++)', 'if(serverOk&&!dataUrl)',
    'readSchoolDocumentAsDataUrl(f)', 'local_archive_available', 'window.dastyarDocumentArchive.put(archivedRow)']) {
    if (!uploadSource.includes(token)) throw new Error('Multi-file offline archive contract is missing: ' + token);
  }
  if (!html.includes('if(__dastyarRealtimeSubscribed)return;') ||
      !html.includes('?180000:300000')) {
    throw new Error('Realtime-first low-polling fallback contract is missing');
  }
  const reconnectGate = html.slice(html.indexOf('<script id="r18-offline-reconnect-gate-v1">'),
    html.indexOf('</script>', html.indexOf('<script id="r18-offline-reconnect-gate-v1">')));
  for (const token of ["wrapGlobal('flushPendingAttendanceToServer'", "wrapGlobal('syncPendingSchoolDocuments'",
    "wrapGlobal('syncPendingSchoolDocumentDeletes'", 'if(blocked())',
    'function pendingAttendanceCount()', 'function attemptPendingAttendanceSync(reason)',
    'function scheduleAttendanceRetry()', 'attendanceRetryMax=120000',
    "localStorage.getItem('dastyar_pending_attendance_v1')",
    "window.addEventListener('online'", "window.addEventListener('focus'",
    "window.addEventListener('visibilitychange'", "setTimeout(function(){attemptPendingAttendanceSync('startup');},1500);"]) {
    if (!reconnectGate.includes(token)) throw new Error('Offline reconnect/attendance retry contract is missing: ' + token);
  }
  if (!reconnectGate.includes('if(blocked()){') ||
      reconnectGate.indexOf('await r18ValidateOfflineSessionOnReconnect()') > reconnectGate.indexOf('window.flushPendingAttendanceToServer()')) {
    throw new Error('Attendance retry must revalidate an offline session before any server write');
  }
  if (!reconnectGate.includes('if(!pendingAttendanceCount()') ||
      !reconnectGate.includes('attendanceRetryDelay=Math.min(attendanceRetryDelay*2,attendanceRetryMax)')) {
    throw new Error('Attendance retry must stop on an empty queue and use bounded backoff');
  }
}
