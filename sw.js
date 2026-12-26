importScripts('./school-config.js', './master-package/runtime/school-config-runtime.js');
// Keep the native IndexedDB opener before the shared worker runtime wraps storage names.
var DASTYAR_NATIVE_IDB_OPEN = self.indexedDB && self.indexedDB.open.bind(self.indexedDB);
var DASTYAR_CONFIG = self.DASTYAR_SCHOOL_CONFIG_API.activate();
var SCHOOL_ID = DASTYAR_CONFIG.school.id;
var CACHE_PREFIX = 'dastyar-shell-' + SCHOOL_ID + '-';
var CACHE = CACHE_PREFIX + 'v118';
var BASE = DASTYAR_CONFIG.deployment.basePath;


self.addEventListener('install', function (event) {
  // A worker is installable only when the complete current shell is fetched,
  // validated against release metadata, and committed to its own versioned cache.
  // Any failure rejects installation, leaving the previous worker/cache untouched.
  event.waitUntil((async function () {
    var cache = await caches.open(CACHE);
    try {
      var versionUrl = new URL(BASE + 'version.json', self.location.origin).href;
      var shellUrl = new URL(BASE + 'index.html', self.location.origin).href;
      var metadataResponse = await fetchNavigationWithTimeout(versionUrl, 12000);
      if (!metadataResponse || !metadataResponse.ok) throw new Error('Release metadata fetch failed');
      var metadata = await metadataResponse.json();
      if (!metadata || !metadata.version || !metadata.build) throw new Error('Release metadata is incomplete');
      var shellResponse = await fetchNavigationWithTimeout(shellUrl, 20000);
      if (!shellResponse || !shellResponse.ok) throw new Error('App shell fetch failed');
      var shellText = await shellResponse.clone().text();
      if (!shellText.includes(String(metadata.version)) || !shellText.includes(String(metadata.build))) {
        throw new Error('App shell does not match the published release metadata');
      }
      await cache.put(shellUrl, shellResponse.clone());
      var verified = await cache.match(shellUrl);
      if (!verified) throw new Error('App shell cache read-back failed');
      var verifiedText = await verified.text();
      if (!verifiedText.includes(String(metadata.version)) || !verifiedText.includes(String(metadata.build))) {
        throw new Error('Cached app shell failed release verification');
      }
      await self.skipWaiting();
    } catch (error) {
      await caches.delete(CACHE).catch(function () {});
      throw error;
    }
  })());
});

self.addEventListener('activate', function (event) {
  event.waitUntil(
    // Keep previous versions until their cached shell/assets have been copied on demand.
    // This avoids turning a worker update into a cold 1.6 MB download on weak connections.
    caches.open(CACHE).then(function (cache) {
      return Promise.all([
        cache.delete(new URL(BASE + 'school-link.html', self.location.origin).href),
        cache.delete(new URL(BASE + 'school-link-v2.html', self.location.origin).href),
        cache.delete(new URL(BASE + '__dastyar_app_shell_meta_v1', self.location.origin).href)
      ]);
    }).then(function () {
      return self.clients.claim();
    }).then(function () {
      // Claim control without navigating any open window.
      // Every school has its own installed-app identity and tenant context;
      // a worker update must never reload or redirect another school's client.
      return self.clients.claim();
    })
  );
});

function openSharedInboxDB(tenantKey) {
  return new Promise(function(resolve, reject) {
    tenantKey = String(tenantKey || '').trim().toLowerCase();
    if (!/^[a-z0-9][a-z0-9-]{2,62}$/.test(tenantKey)) {
      reject(new Error('School key is invalid; refusing to open a shared inbox.'));
      return;
    }
    if (typeof DASTYAR_NATIVE_IDB_OPEN !== 'function') {
      reject(new Error('Native IndexedDB is unavailable.'));
      return;
    }
    // Match the exact per-school name installed by school-config-runtime.js in app pages.
    var databaseName = 'dastyar-' + tenantKey + '--dastyar_shared_inbox_pending';
    var req = DASTYAR_NATIVE_IDB_OPEN(databaseName, 1);
    req.onupgradeneeded = function() {
      var db = req.result;
      if (!db.objectStoreNames.contains('items')) db.createObjectStore('items', { keyPath: 'id' });
    };
    req.onsuccess = function() { resolve(req.result); };
    req.onerror = function() { reject(req.error || new Error('IndexedDB unavailable')); };
  });
}
async function handleSharedInboxPost(request) {
  var requestUrl = new URL(request.url);
  var tenantKey = String(requestUrl.searchParams.get('school') || '').trim().toLowerCase();
  if (!/^[a-z0-9][a-z0-9-]{2,62}$/.test(tenantKey)) {
    return new Response('شناسه مدرسه در لینک اشتراک‌گذاری معتبر نیست.', {
      status: 400,
      headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' }
    });
  }
  var form = await request.formData();
  var files = form.getAll('files').filter(function(x) { return x instanceof File && x.size > 0; });
  if (!files.length) files = form.getAll('file').filter(function(x) { return x instanceof File && x.size > 0; });
  var db = await openSharedInboxDB(tenantKey);
  try {
    if (files.length) {
      await new Promise(function(resolve, reject) {
        var tx = db.transaction('items', 'readwrite');
        var store = tx.objectStore('items');
        files.forEach(function(file) {
          store.put({
            id: 'share-' + Date.now() + '-' + Math.random().toString(36).slice(2),
            tenantKey: tenantKey,
            file: file,
            title: String(form.get('title') || '').slice(0, 240),
            text: String(form.get('text') || '').slice(0, 1000),
            url: String(form.get('url') || '').slice(0, 2000),
            receivedAt: new Date().toISOString()
          });
        });
        tx.oncomplete = resolve;
        tx.onerror = function() { reject(tx.error || new Error('Shared file storage failed')); };
        tx.onabort = function() { reject(tx.error || new Error('Shared file storage aborted')); };
      });
    }
  } finally {
    db.close();
  }
  var redirectUrl = new URL(BASE + '?shared=1', self.location.origin);
  redirectUrl.searchParams.set('source', 'pwa');
  redirectUrl.searchParams.set('school', tenantKey);
  // Preserve only the public tenant context supplied by this school's verified manifest.
  var contextId = String(requestUrl.searchParams.get('r18_tenant_id') || '');
  var contextKey = String(requestUrl.searchParams.get('r18_tenant_key') || '').trim().toLowerCase();
  var contextName = String(requestUrl.searchParams.get('r18_tenant_name') || '');
  if (requestUrl.searchParams.get('r18_tenant_context') === '1' &&
      contextKey === tenantKey &&
      /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(contextId) &&
      contextName.trim().length >= 2 && contextName.length <= 120) {
    redirectUrl.searchParams.set('r18_tenant_context', '1');
    redirectUrl.searchParams.set('r18_tenant_id', contextId);
    redirectUrl.searchParams.set('r18_tenant_key', contextKey);
    redirectUrl.searchParams.set('r18_tenant_name', contextName);
  }
  return Response.redirect(redirectUrl.href, 303);
}

function cacheSuccessfulResponse(cache, request, response) {
  if (!response || !response.ok || response.type === 'opaque') return Promise.resolve();
  return cache.put(request, response.clone()).catch(function () {});
}

// Read the current school cache first, then recover a missing entry from an older
// cache belonging to this same school. Copy recovered entries into the current cache.
function matchSchoolCache(cache, request) {
  return cache.match(request).then(function (currentResponse) {
    if (currentResponse) return currentResponse;
    return caches.keys().then(function (keys) {
      var previousCaches = keys.filter(function (key) {
        return key.indexOf(CACHE_PREFIX) === 0 && key !== CACHE;
      });
      // Probe preserved versions concurrently. Sequentially opening every old
      // cache on each asset miss makes startup slower after repeated deployments.
      return Promise.all(previousCaches.map(function (name) {
        return caches.open(name).then(function (oldCache) {
          return oldCache.match(request);
        }).catch(function () {
          return null;
        });
      })).then(function (responses) {
        var foundIndex = responses.findIndex(function (response) { return !!response; });
        return foundIndex < 0 ? null : responses[foundIndex];
      }).then(function (previousResponse) {
        if (!previousResponse) return null;
        return cacheSuccessfulResponse(cache, request, previousResponse).then(function () {
          return previousResponse;
        });
      });
    });
  });
}

function fetchNavigationWithTimeout(request, timeoutMs) {
  var controller = new AbortController();
  var timeout = setTimeout(function () { controller.abort(); }, timeoutMs);
  return fetch(request, { cache: 'no-store', signal: controller.signal }).finally(function () {
    clearTimeout(timeout);
  });
}

function navigationUnavailableResponse() {
  return new Response(
    '<!doctype html><html lang="fa" dir="rtl"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>اتصال به مدرسه برقرار نشد</title><body style="font-family:tahoma;text-align:center;padding:24px;line-height:2"><h3>اتصال به صفحه مدرسه برقرار نشد.</h3><p>اطلاعات مدرسه حذف نشده است. اتصال اینترنت را بررسی کنید و دوباره تلاش کنید.</p><button onclick="location.reload()">تلاش دوباره</button></body></html>',
    { status: 503, headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' } }
  );
}

 // Online navigations always prefer the current published HTML. Cached copies are
 // used only when the network is unavailable, preserving the existing offline shell.
function fetchFreshShellOrOffline(request, cache, cacheKey) {
  return fetchNavigationWithTimeout(request, 8000).then(function (response) {
    if (response && response.ok) {
      return cacheSuccessfulResponse(cache, cacheKey, response).then(function () { return response; });
    }