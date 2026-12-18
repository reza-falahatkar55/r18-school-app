import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const html = fs.readFileSync('index.html', 'utf8');
const worker = fs.readFileSync('sw.js', 'utf8');
const manifest = fs.readFileSync('supabase/functions/r18-school-pwa-manifest/index.ts', 'utf8');

const bootstrapStart = html.indexOf('(function restoreR18TenantContextBeforeAppBoot(){');
const bootstrapEnd = html.indexOf('\nwindow.DASTYAR_CONFIG =', bootstrapStart);
assert.ok(bootstrapStart >= 0 && bootstrapEnd > bootstrapStart, 'tenant bootstrap must exist');
const bootstrap = html.slice(bootstrapStart, bootstrapEnd);

const tenantId = 'd5cdb2d7-1a3b-437b-bc4e-1e8ff7f7a7c8';
const baseConfig = () => ({
  school: { id: 'r18-master-shared', displayName: 'مدرسه پایه', academicYear: '1405-1406' },
  storage: { namespace: 'r18-master-shared', preserveLegacyNames: false },
  pwa: { name: 'دستیار مدرسه' }
});
function runBootstrap(search, storage) {
  const values = new Map();
  const window = { location: { search }, DASTYAR_SCHOOL_CONFIG: baseConfig() };
  const local = storage || {
    getItem(key) { return values.has(key) ? values.get(key) : null; },
    setItem(key, value) { values.set(key, String(value)); },
    removeItem(key) { values.delete(key); }
  };
  const session = {
    getItem(key) { return values.has('session:' + key) ? values.get('session:' + key) : null; },
    setItem(key, value) { values.set('session:' + key, String(value)); },
    removeItem(key) { values.delete('session:' + key); }
  };
  vm.runInNewContext(bootstrap, {
    window,
    localStorage: local,
    sessionStorage: session,
    console: { warn() {} },
    URLSearchParams
  });
  return window;
}



test('a matching validated PWA URL context wins over a stale cache entry with the same school key', () => {
  const stale = {
    tenantId: '2684c2a9-4404-4850-bcee-0fa33a1d7225',
    tenantKey: 'test2',
    tenantName: 'مدرسه قدیمی',
    principalName: '',
    academicYear: '1404-1405',
    updatedAt: Date.now()
  };
  const storage = {
    getItem(key) {
      if (key === 'r18_pwa_tenant_contexts_v2') return JSON.stringify({ test2: stale });
      return null;
    },
    setItem() {}
  };
  const query = new URLSearchParams({
    source: 'pwa',
    school: 'test2',
    r18_tenant_context: '1',
    r18_tenant_id: tenantId,
    r18_tenant_key: 'test2',
    r18_tenant_name: 'مدرسه آزمایشی دوم'
  });
  const result = runBootstrap('?' + query.toString(), storage);
  assert.equal(result.__R18_EXPECTED_TENANT_ID, tenantId);
  assert.equal(result.DASTYAR_SCHOOL_CONFIG.school.displayName, 'مدرسه آزمایشی دوم');
});

test('installed school PWA uses its matching local cache when the launch URL has no tenant context', () => {
  const saved = {
    tenantId,
    tenantKey: 'test2',
    tenantName: 'مدرسه آزمایشی دوم',
    principalName: '',
    academicYear: '1405-1406',
    updatedAt: Date.now()
  };
  const storage = {
    getItem(key) {
      if (key === 'r18_pwa_tenant_contexts_v2') return JSON.stringify({ test2: saved });
      return null;
    },
    setItem() {}
  };
  const result = runBootstrap('?source=pwa&school=test2', storage);
  assert.equal(result.__R18_EXPECTED_TENANT_ID, tenantId);
  assert.equal(result.__R18_EXPECTED_TENANT_KEY, 'test2');
});

test('installed school PWA falls back to its matching local cache when URL tenant data is invalid', () => {
  const saved = {
    tenantId,
    tenantKey: 'test2',
    tenantName: 'مدرسه آزمایشی دوم',
    principalName: '',
    academicYear: '1405-1406',
    updatedAt: Date.now()
  };
  const storage = {
    getItem(key) {
      if (key === 'r18_pwa_tenant_contexts_v2') return JSON.stringify({ test2: saved });
      return null;
    },
    setItem() {}
  };
  const query = new URLSearchParams({
    source: 'pwa',
    school: 'test2',
    r18_tenant_context: '1',
    r18_tenant_id: 'not-a-uuid',
    r18_tenant_key: 'test2',
    r18_tenant_name: 'مدرسه نامعتبر'
  });
  const result = runBootstrap('?' + query.toString(), storage);
  assert.equal(result.__R18_EXPECTED_TENANT_ID, tenantId);
  assert.equal(result.__R18_EXPECTED_TENANT_KEY, 'test2');
});

test('installed school PWA starts from its URL context when localStorage is unavailable', () => {
  const blockedStorage = {
    getItem() { throw new Error('Storage access denied'); },
    setItem() { throw new Error('Storage access denied'); }
  };
  const query = new URLSearchParams({
    source: 'pwa',
    school: 'test2',
    r18_tenant_context: '1',
    r18_tenant_id: tenantId,
    r18_tenant_key: 'test2',
    r18_tenant_name: 'مدرسه آزمایشی دوم'
  });
  const result = runBootstrap('?' + query.toString(), blockedStorage);
  assert.equal(result.__R18_EXPECTED_TENANT_ID, tenantId);
  assert.equal(result.__R18_EXPECTED_TENANT_KEY, 'test2');
  assert.equal(result.DASTYAR_SCHOOL_CONFIG.school.id, 'test2');
  assert.equal(result.DASTYAR_SCHOOL_CONFIG.storage.namespace, 'test2');
});

test('a mismatched URL context is rejected in favor of only the matching school cache entry', () => {
  const saved = {
    tenantId,
    tenantKey: 'test2',
    tenantName: 'مدرسه آزمایشی دوم',
    principalName: '',
    academicYear: '1405-1406',
    updatedAt: Date.now()
  };
  const storage = {
    getItem(key) {
      if (key === 'r18_pwa_tenant_contexts_v2') return JSON.stringify({ test2: saved });
      return null;
    },
    setItem() {}
  };
  const query = new URLSearchParams({
    source: 'pwa',
    school: 'test2',
    r18_tenant_context: '1',
    r18_tenant_id: '2684c2a9-4404-4850-bcee-0fa33a1d7225',
    r18_tenant_key: 'test1',
    r18_tenant_name: 'مدرسه آزمایشی اول'
  });
  const result = runBootstrap('?' + query.toString(), storage);
  assert.equal(result.__R18_EXPECTED_TENANT_ID, tenantId);
  assert.equal(result.__R18_EXPECTED_TENANT_KEY, 'test2');
});

test('school manifest carries each tenant identity in start_url and share_target', () => {
  assert.match(manifest, /startUrl\.searchParams\.set\("r18_tenant_context", "1"\)/);
  assert.match(manifest, /startUrl\.searchParams\.set\("r18_tenant_id", context\.tenant_id\)/);
  assert.match(manifest, /startUrl\.searchParams\.set\("r18_tenant_key", key\)/);
  assert.match(manifest, /startUrl\.searchParams\.set\("r18_tenant_name", name\)/);
  assert.match(manifest, /start_url: startUrl\.href/);
  assert.match(manifest, /shareActionUrl\.searchParams\.set\("r18_tenant_context", "1"\)/);
});

test('service worker preserves only matching, well-formed tenant context after share-target POST', () => {
  const start = worker.indexOf('async function handleSharedInboxPost(request)');
  const end = worker.indexOf('\nfunction cacheSuccessfulResponse', start);
  assert.ok(start >= 0 && end > start);
  const handler = worker.slice(start, end);
  assert.match(handler, /contextKey === tenantKey/);
  assert.match(handler, /contextId/);
  assert.match(handler, /contextName\.trim\(\)\.length >= 2/);
  assert.match(handler, /redirectUrl\.searchParams\.set\('r18_tenant_id', contextId\)/);
});
