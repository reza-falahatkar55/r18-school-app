importScripts('./school-config.js', './master-package/runtime/school-config-runtime.js');
// Keep the native IndexedDB opener before the shared worker runtime wraps storage names.
var DASTYAR_NATIVE_IDB_OPEN = self.indexedDB && self.indexedDB.open.bind(self.indexedDB);
var DASTYAR_CONFIG = self.DASTYAR_SCHOOL_CONFIG_API.activate();
var SCHOOL_ID = DASTYAR_CONFIG.school.id;
var CACHE_PREFIX = 'dastyar-shell-' + SCHOOL_ID + '-';
var CACHE = CACHE_PREFIX + 'v113';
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
    return matchSchoolCache(cache, cacheKey).then(function (cached) {
      return cached || response || navigationUnavailableResponse();
    });
  }).catch(function () {
    return matchSchoolCache(cache, cacheKey).then(function (cached) {
      return cached || navigationUnavailableResponse();
    });
  });
}

// Sensitive school/login URLs are never cached with query parameters. Fetch the
// canonical token-free HTML first; use only this cache's previous copy offline.
function fetchFreshAuthPageOrOffline(url, cache) {
  return fetchNavigationWithTimeout(url, 8000).then(function (response) {
    if (response && response.ok) {
      return cacheSuccessfulResponse(cache, url, response).then(function () { return response; });
    }
    return cache.match(url).then(function (cached) {
      return cached || response || navigationUnavailableResponse();
    });
  }).catch(function () {
    return cache.match(url).then(function (cached) {
      return cached || navigationUnavailableResponse();
    });
  });
}

// Cache lookup is only an offline fallback. A stalled CacheStorage must not
// leave an otherwise reachable school page blank indefinitely.
function getCachedShellOrUnavailable(cacheKey) {
  return new Promise(function (resolve) {
    var settled = false;
    var timer = setTimeout(function () {
      if (settled) return;
      settled = true;
      resolve(null);
    }, 10000);
    caches.open(CACHE).then(function (cache) {
      return matchSchoolCache(cache, cacheKey);
    }).then(function (cached) {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(cached || null);
    }).catch(function () {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(null);
    });
  });
}

self.addEventListener('fetch', function (event) {
  var requestUrl = new URL(event.request.url);

  // Preserve the Android/Web Share Target path exactly as a local IndexedDB handoff.
  if (event.request.method === 'POST' &&
      requestUrl.origin === self.location.origin &&
      requestUrl.pathname === BASE &&
      requestUrl.searchParams.has('share-target')) {
    event.respondWith(handleSharedInboxPost(event.request).catch(function(err) {
      console.error('Share target receive failed', err);
      return Response.redirect(new URL(BASE + '?shared=error', self.location.origin).href, 303);
    }));
    return;
  }

  if (event.request.method !== 'GET' ||
      requestUrl.origin !== self.location.origin ||
      requestUrl.pathname.indexOf(BASE) !== 0) return;

  // A verified OIDC return carries tenant context and a one-time school-link token.
  // Let the browser deliver this navigation directly; do not hold it behind the
  // app-shell network timeout or a CacheStorage write before the login UI can render.
  if (event.request.mode === 'navigate' && requestUrl.searchParams.get('r18_auth_return') === '1') return;

  // Keep the tiny school-link bootstrap documents and public runtime config on the
  // browser's native network path. They must not wait for CacheStorage writes or
  // cache recovery before the redirect to the authenticated school endpoint.
  // Version metadata must always come from the network, never from an old shell cache.
  if (requestUrl.pathname === BASE + 'version.json') return;

  if (requestUrl.pathname === BASE + 'school-link.html' ||
      requestUrl.pathname === BASE + 'school-link-v2.html' ||
      requestUrl.pathname === BASE + 'school-config.js') return;

  // Authentication handoff pages must use native browser navigation on every device.
  // Do not serve them from an old service-worker cache or delay them behind a background refresh.
  // The token and verified tenant context stay in the URL and are never cached by this worker.
  // Only the explicitly marked secure bootstrap bypasses the worker.
  // The remaining one-time login form uses a canonical token-free cache path below.
  if (event.request.mode === 'navigate' &&
      (requestUrl.pathname === BASE || requestUrl.pathname === BASE + 'index.html') &&
      requestUrl.searchParams.get('r18_secure_link_boot') === '1') return;

  // Verified tenant handoff uses the browser's native navigation path.
  // The lightweight tenant login page must also use native navigation; do not cache a tenant query URL.
  if (requestUrl.pathname === BASE + 'r18-fast-entry.html') return;
  // Keep the legacy secure-link bootstrap on native navigation only.
  // Normal auth-return URLs use the generic query-free app-shell cache key below;
  // the browser URL (and its verified tenant context) remains unchanged.
  if ((requestUrl.pathname === BASE || requestUrl.pathname === BASE + 'index.html') &&
      requestUrl.searchParams.get('r18_secure_link_boot') === '1') {
    return;
  }


  // One-time login URLs must never be stored with their query parameters in CacheStorage.
  var isSensitiveAuthNavigation = event.request.mode === 'navigate' &&
    requestUrl.pathname === BASE + 'r18-login.html';
  if (isSensitiveAuthNavigation) {
    // The HTML is static; flow IDs and one-time school tokens live only in the browser URL.
    // Cache the canonical path without query parameters, return it immediately, and refresh
    // that token-free copy in the background. No token-bearing URL enters CacheStorage.
    var authPageUrl = requestUrl.origin + requestUrl.pathname;
    var authCachePromise = caches.open(CACHE);
    event.respondWith(authCachePromise.then(function (cache) {
      return fetchFreshAuthPageOrOffline(authPageUrl, cache);
    }));
    return;
  }

  // Deliver the online app shell as soon as the network response arrives.
  // CacheStorage is strictly a background task and must never hold the page response.
  if (event.request.mode === 'navigate' &&
      (requestUrl.pathname === BASE || requestUrl.pathname === BASE + 'index.html')) {
    var shellPageKey = BASE + 'index.html';
    // In airplane mode, do not spend the network timeout before opening the
    // already-warmed, school-scoped app shell from CacheStorage.
    if (self.navigator && self.navigator.onLine === false) {
      event.respondWith(getCachedShellOrUnavailable(shellPageKey).then(function (cached) {
        return cached || navigationUnavailableResponse();
      }));
      return;
    }
    var shellNetworkResponse = fetchNavigationWithTimeout(event.request, 8000);
    // Register the cache write while the FetchEvent is still being dispatched.
    // The page response remains network-first and is not delayed by CacheStorage.
    event.waitUntil(shellNetworkResponse.then(function (response) {
      if (response && response.ok) {
        return caches.open(CACHE).then(function (shellCache) {
          return cacheSuccessfulResponse(shellCache, shellPageKey, response);
        });
      }
    }).catch(function () {}));
    event.respondWith(shellNetworkResponse.then(function (response) {
      if (response && response.ok) return response;
      return getCachedShellOrUnavailable(shellPageKey).then(function (cached) {
        return cached || response || navigationUnavailableResponse();
      });
    }).catch(function () {
      return getCachedShellOrUnavailable(shellPageKey).then(function (cached) {
        return cached || navigationUnavailableResponse();
      });
    }));
    return;
  }

  event.respondWith((async function () {
    var cache = await caches.open(CACHE);

    // The main app shell is cache-first for instant/offline startup.
    // The parent portal remains network-first so recent login/import fixes are
    // not hidden behind an older cached parents.html. Offline use still falls
    // back to the last successfully cached copy.
    if (event.request.mode === 'navigate') {
      var isAppShell = requestUrl.pathname === BASE || requestUrl.pathname === BASE + 'index.html';
      var isParentPortal = requestUrl.pathname === BASE + 'parents.html';
      var pageKey = isAppShell ? BASE + 'index.html' : event.request;

      // App shell and parent portal deliberately use different strategies:
      // app shell is immediate/cache-first; parent portal is network-first.

      // Parent portal remains network-first so current access/import fixes are used.
      if (isParentPortal) {
        try {
          var freshPage = await fetchNavigationWithTimeout(event.request, 4500);
          if (freshPage && freshPage.ok) {
            await cacheSuccessfulResponse(cache, pageKey, freshPage);
            return freshPage;
          }
          var fallbackPage = await matchSchoolCache(cache, pageKey);
          return fallbackPage || freshPage;
        } catch (error) {
          var offlinePage = await matchSchoolCache(cache, pageKey);
          if (offlinePage) return offlinePage;
          throw error;
        }
      }

      var cachedPage = await cache.match(pageKey);
      if (cachedPage) return cachedPage;

      try {
        var freshPage = await fetch(event.request);
        await cacheSuccessfulResponse(cache, pageKey, freshPage);
        return freshPage;
      } catch (error) {
        return new Response(
          '<!doctype html><html lang="fa" dir="rtl"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>دستیار مدرسه</title><body style="font-family:tahoma;text-align:center;padding:24px">اتصال صفحه برقرار نشد. لطفاً اتصال اینترنت را بررسی و دوباره تلاش کنید.</body></html>',
          { status: 503, headers: { 'Content-Type': 'text/html; charset=utf-8' } }
        );
      }
    }

    // Same-origin static assets are also cache-first; successful misses are cached.
    var cached = await matchSchoolCache(cache, event.request);
    if (cached) return cached;

    var response = await fetch(event.request);
    await cacheSuccessfulResponse(cache, event.request, response);
    return response;
  })());
});
