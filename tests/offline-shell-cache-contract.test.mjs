import fs from 'node:fs';
import vm from 'node:vm';
import assert from 'node:assert/strict';

const source = fs.readFileSync('sw.js', 'utf8');
const cacheVersionMatch = source.match(/var CACHE = CACHE_PREFIX \+ '(v[0-9]+)';/);
assert.ok(cacheVersionMatch, 'service worker must declare a versioned school cache');
const expectedCacheName = 'dastyar-shell-r18-master-shared-' + cacheVersionMatch[1];
assert.match(source, /fetchNavigationWithTimeout\(versionUrl, 12000\)/);
assert.match(source, /fetchNavigationWithTimeout\(shellUrl, 20000\)/);
assert.match(source, /shellText\.includes\(String\(metadata\.version\)\)/);
assert.match(source, /await cache\.put\(shellUrl, shellResponse\.clone\(\)\)/);
assert.match(source, /var verified = await cache\.match\(shellUrl\)/);
assert.match(source, /await caches\.delete\(CACHE\)/);
assert.match(source, /throw error/);
assert.match(source, /await self\.skipWaiting\(\)/);
assert.match(source, /event\.waitUntil\(shellNetworkResponse\.then/);
assert.match(source, /\}, 10000\);/);

const listeners = new Map();
const cacheStores = new Map();
const origin = 'https://reza-falahatkar55.github.io';
const basePath = '/r18-school-app/';
const canonicalShell = new URL(basePath + 'index.html', origin).href;

function cacheKey(request) {
  const raw = typeof request === 'string' ? request : request.url;
  return new URL(raw, origin).href;
}
const caches = {
  async open(name) {
    if (!cacheStores.has(name)) {
      const entries = new Map();
      cacheStores.set(name, {
        async put(request, response) { entries.set(cacheKey(request), response.clone()); },
        async match(request) {
          const value = entries.get(cacheKey(request));
          return value ? value.clone() : undefined;
        }
      });
    }
    return cacheStores.get(name);
  },
  async keys() { return [...cacheStores.keys()]; },
  async delete(name) { return cacheStores.delete(name); }
};

const self = {
  location: { origin, href: origin + basePath + 'sw.js' },
  navigator: { onLine: true },
  indexedDB: null,
  DASTYAR_SCHOOL_CONFIG_API: {
    activate() {
      return {
        school: { id: 'r18-master-shared' },
        deployment: { basePath }
      };
    }
  },
  addEventListener(name, callback) { listeners.set(name, callback); },
  async skipWaiting() {},
  clients: { async claim() {}, async matchAll() { return []; } }
};

const context = {
  self, caches, URL, Response, AbortController, Promise, Map, Set,
  String, Number, Array, Object, RegExp, Error, Math, Date, JSON,
  console, setTimeout, clearTimeout,
  importScripts() {},
  fetch: async input => {
    const url = typeof input === 'string' ? input : input.url;
    if (new URL(url, origin).pathname === basePath + 'version.json') {
      return new Response(JSON.stringify({version:'2026.12.17.89',build:'20261217-attendance-save-timeout-v89'}), {
        status: 200, headers: { 'Content-Type': 'application/json' }
      });
    }
    if (new URL(url, origin).href === canonicalShell) {
      return new Response('<html>generic R18 shell 2026.12.17.89 20261217-attendance-save-timeout-v89</html>', {
        status: 200,
        headers: { 'Content-Type': 'text/html; charset=utf-8' }
      });
    }
    throw new Error('Unexpected network request in worker contract test: ' + url);
  }
};
vm.createContext(context);
vm.runInContext(source, context, { filename: 'sw.js' });

const installWaits = [];
listeners.get('install')({
  waitUntil(promise) { installWaits.push(promise); }
});
await Promise.all(installWaits);
assert.ok(cacheStores.has(expectedCacheName), 'current versioned shell cache should be created');
const installedShell = await (await caches.open(expectedCacheName)).match(canonicalShell);
assert.ok(installedShell, 'worker installation must pre-cache the canonical generic shell');
assert.equal(await installedShell.text(), '<html>generic R18 shell 2026.12.17.89 20261217-attendance-save-timeout-v89</html>');

self.navigator.onLine = false;
let offlineResponsePromise;
listeners.get('fetch')({
  request: {
    url: origin + basePath + '?source=pwa&school=school-a',
    method: 'GET',
    mode: 'navigate'
  },
  respondWith(promise) { offlineResponsePromise = promise; },
  waitUntil() {}
});
assert.ok(offlineResponsePromise, 'offline PWA launch must be handled by the service worker');
const offlineResponse = await offlineResponsePromise;
assert.equal(offlineResponse.status, 200);
assert.equal(await offlineResponse.text(), '<html>generic R18 shell 2026.12.17.89 20261217-attendance-save-timeout-v89</html>');
console.log('PWA shell is pre-cached on worker install and served for an offline school-specific app launch.');
