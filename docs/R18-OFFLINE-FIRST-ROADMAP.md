# R18 Offline-First Implementation Roadmap

Status: IN PROGRESS — v83 adds mandatory app-shell/auth-client precaching and removes the online Supabase-client gate from offline password verification; real Android airplane-mode acceptance is still required.
Date: 2026-12-16

## Authoritative baseline (user decision)
- The exact working version in current use is the baseline: reza-falahatkar55/r18-school-app, main, release 2026.12.16.79, commit e2d579d688499060be7cf7611acf35d3f0f56f6e.
- Do NOT replace this baseline with the older private mother-repository snapshot.
- The private mother repository reza-falahatkar55/master-school-3mode-ha-2026 is a source of additional features and implementation references only. Selectively port only verified useful capabilities that are absent from v79 and compatible with the live app.
- Compare before copying. No whole-file overwrite, no blind merge, and no removal of working v79 behavior.
- The eventual tested implementation must be synchronized back into the shared mother workflow and published as the same shared application for all existing and future schools.

## Non-negotiable scope
- Keep the commercial SaaS project completely separate.
- Keep one shared R18 app for all current and future schools; tenant data remains strictly isolated.
- Do not change owner panel behavior, school creation, account creation, school links/routing, login UI appearance, or unrelated manager/teacher behavior.
- Owner panel, school creation, and new account creation remain online-only.
- First login on a device requires internet. Offline login is only for a device/profile that has previously completed an online login and has a locally available, bounded offline credential/session.
- Never store raw passwords, service-role keys, or privileged secrets in browser storage.
- Every local record, cache entry, queue item, and file must be scoped to tenant + user/device context. Switching schools must not mix caches.
- Reconnect must validate current user/tenant status and stop offline privileges when the bounded offline lease expires.
- Prefer local snapshot + incremental/delta sync; avoid polling and repeated full-table reads.

## Work phases
1. Inspect and compare the complete v79 live source with the private mother source, including app shell, login, owner/admin/teacher flows, service worker, offline cache, queues, file storage, and school routing.
2. Keep v79 as the working branch baseline. Record the mother-repo features missing from v79 in a feature-by-feature compatibility matrix. Do not copy code until the surrounding contracts are understood.
3. Verify backup/restore coverage for both Git repositories and both R18 Supabase projects. Keep database data backups separate from Git source backups.
4. Complete offline login using a device-profile-scoped password verifier and a bounded lease. First login stays online; never store the raw password.
5. Audit all manager/teacher read and write paths. Reuse the existing local snapshot, IndexedDB queue, and delta sync; classify any direct-fetch or server-only operations.
6. Ensure the app shell and required same-origin assets can start offline after one successful online warm-up. Check service-worker import dependencies and external CDN assets without slowing weak-network startup.
7. Make eligible manager/teacher screens read from a tenant-scoped local snapshot; explicitly classify operations that remain online-only.
8. Ensure offline writes are durable, idempotent, retryable, and conflict-aware; preserve queue on app close/restart.
9. Reuse the existing incremental sync RPC only after its schema, auth scope, and client behavior are verified. Do not add a duplicate change-log migration.
10. Handle files explicitly: previously downloaded files available offline; new uploads queued locally and sent after reconnect; show pending/failed state.
11. Verify: first online login; same-device offline login; server-down behavior; lease expiry/revocation on reconnect; queue durability; no duplicate writes; conflicts; file availability; two devices in one school; strict isolation across two schools; owner panel unchanged; measure Supabase reads/writes before and after.
12. Publish only after all automated checks and manual acceptance tests pass. Confirm deployed release metadata separately from on-device cache update.

## Current v79 baseline findings (read-only)
- Public Pages release is v79 (2026.12.16.79), commit e2d579d688499060be7cf7611acf35d3f0f56f6e.
- Browser storage is already namespaced by school key through the school-config runtime. The runtime validates that storage.namespace matches school.id and prevents access to another school's prefixed IndexedDB namespace.
- DastyarOffline already uses IndexedDB stores for queued writes, sync queue, cached GET responses, and pending documents. Its queue is persisted and retried after reconnect.
- A local school snapshot is stored in the namespaced IndexedDB/localStorage. The persistent delta-sync script loads this snapshot before login and uses it when offline.
- v79 already contains a persistent delta-sync client (script dastyar-persistent-delta-sync-20261205), a tenant/class-scoped cursor, batched record fetches after change events, and Realtime notifications through sa_sync_pulse.
- The data-plane migration r18_incremental_sync_change_log (version 20261214154751) is already applied to Dastyar-R18-Data-Test. Read-only inspection confirmed sa_sync_changes, sa_sync_pulse, and get_sa_sync_changes exist, with 24 sync triggers. Do not apply a duplicate migration.
- reloadAll is wrapped in v79 with local-first behavior: offline it loads the snapshot; if a valid cursor exists it runs delta sync; if a local snapshot exists but no cursor exists it establishes one full baseline before switching to incremental updates. A first device with no snapshot still needs a one-time online baseline.
- The existing Realtime fallback polls the small pulse row at different intervals for manager and teacher. The exact read cost and any safe reduction must be measured before changing it.
- The current live app's offline behavior is still partial: first online login is required, password-based offline login was missing, and some direct-fetch/file/feature flows still need an explicit audit.
- The private mother main is an older snapshot at commit 0506c820981f2a5f2994d13d4bd56049e7394935; its source-import/version.json reports 2026.10.28.54. It must not be used as a whole-app replacement for v79.
- The private mother root index also contains the persistent delta-sync client, IndexedDB-backed DastyarOffline queue, local snapshot restore, local-only mode, and manual offline teacher-pack export/import. These capabilities are already present in v79; no whole-file or duplicate migration port is needed.
- The private mother service worker is older (cache generation v43) than the live v79 service worker (v63). Do not copy the mother service worker over the live one.

## First implementation milestone
- Draft PR: https://github.com/reza-falahatkar55/r18-school-app/pull/17
- Branch: feat/offline-first-from-v79-20261216
- Added a device-profile marker and PBKDF2-SHA-256 verifier (210,000 iterations); raw passwords are not stored.
- Offline login is bound to the exact school tenant key/id, username, role, local user roster, and local snapshot.
- Offline credential lease is 14 days and is renewed only after a successful online credential login.
- When internet returns after offline login, queued writes, attendance, documents, and delta sync remain blocked until the saved Supabase session is refreshed and get_school_user_context confirms the same tenant, account, and role. A transient server outage preserves the queue; a definitive membership/auth denial removes that local credential and returns to login.
- Existing online direct-login endpoint, UI, owner panel, school creation, account creation, routes, database schema, and RLS were not changed.
- Automated checks passed on run 49827656853 and the corresponding pull-request run 49827640148, including inline-script syntax, PBKDF2 verifier behavior, wrong-password rejection, tenant/role mismatch rejection, incomplete-snapshot rejection, lease expiry, successful reconnect validation, transient-outage queue gating, revoked-membership cleanup, reconnect on app resume, and existing v79 PWA/branding checks.
- This remains a draft and is not merged or published. Real Android/PWA airplane-mode and server-down testing is still required.
- The private mother repository's package workflow had all syntax, regression, and Edge Function checks pass, but its final live Pages service-worker content assertion failed despite HTTP 200. This is a stale expectation against the newer live v79 service worker, consistent with the identified mother/live source drift; it is not evidence that the v79 app itself is down.

## Backups
- Live repository backup branch: backup/pre-offline-first-20261216 at v79 commit e2d579d688499060be7cf7611acf35d3f0f56f6e.
- Private mother repository backup branch: backup/pre-offline-first-20261216 at commit 0506c820981f2a5f2994d13d4bd56049e7394935.
- Live-repo working branch: feat/offline-first-from-v79-20261216, created from v79.
- Mother-repo reference branch: feat/r18-offline-first-20261216; it contains this roadmap, not application-code changes.
- Encrypted logical database backup completed successfully in GitHub Actions run 49822526151. Artifact: supabase-encrypted-backups-49822526151, ID 17013250101, SHA-256 d05142d976b7d64134b9a595738b532a05b92493a561931daae57496c298ac73, expires 2026-12-23. It contains database schema/data/roles and Auth/Storage database metadata for both R18 projects. It does not include binary objects stored in Supabase Storage buckets; those require a separate object backup if they are in scope.
- The encrypted artifact was downloaded and its ZIP SHA-256 was verified against GitHub's artifact digest. It has not yet been restored into a separate database, so restore integrity is not claimed.
- Git backup branches are persistent source checkpoints; database artifact is encrypted and temporary (7-day retention), so it must be downloaded and stored securely by the owner.

## Release gate
No production database migration, main-branch merge, or Pages publish until the v79-based diff is reviewed, automated checks pass, tenant-isolation checks pass, and the backup artifact is preserved. If any test cannot be executed, report it explicitly and do not claim complete offline support.

## Detailed v79 capability audit and follow-up status (2026-12-16)

| Capability | Verified source evidence | Status |
|---|---|---|
| School-scoped browser storage | school-config-runtime validates storage.namespace === school.id and prefixes IndexedDB and Web Storage names | Present |
| Durable queued writes | DastyarOffline IndexedDB stores queue and sync_queue; queue retry and recovery paths are present | Present |
| Cached REST GET responses | IndexedDB responses store and response read/write helpers are present | Present; endpoint-by-endpoint freshness audit remains |
| Local school snapshot | Persistent local snapshot restore and local-first reloadAll wrapper are present | Present; full manager/teacher screen coverage remains to audit |
| Incremental synchronization | get_sa_sync_changes client, tenant/class cursor, batched delta application and sa_sync_pulse fallback are present | Present; read-cost measurement and safe interval optimization remain |
| Database change journal | Data-Test project has sa_sync_changes, sa_sync_pulse, get_sa_sync_changes and change triggers across supported tables | Present; no duplicate migration required |
| PWA app shell | Service worker v67 precaches the app HTML and local Supabase client during install, then serves the shell cache-first | Implemented in v83; real-device acceptance remains |
| Offline attendance writes | Dedicated local attendance queue and reconnect flush are present | Present; real-device durability and duplicate-write acceptance tests remain |
| Offline document writes | Pending-document IndexedDB store, document archive, pending upload/delete queues and reconnect handlers are present; completed uploads retain a separate local file copy. | Implemented; Android durability and reconnect acceptance tests remain. |
| Remote school document files | Open/download/print/edit now checks the tenant-scoped IndexedDB archive first; online files up to 15 MiB are cached on demand. The full snapshot stores only file metadata, not duplicate base64 bytes. Successful multi-file uploads cache each selected file independently. | Implemented on v80 branch; files over 15 MiB and browser quota failures remain online-only and are reported. |
| Offline password login | PBKDF2-SHA-256 verifier, device marker, 14-day lease and complete-snapshot check in the shared live source | Implemented in main v81; real-device acceptance remains |
| Safe reconnect after offline session | Sync, attendance and document flushes are gated until Supabase session and tenant/account/role membership are revalidated | Implemented in main v81; real-device acceptance remains |
| Multi-school offline credential coexistence | Credential key and revocation cleanup include tenant ID + school key | Implemented in main v81; automated regression check added |
| Feature-specific direct-fetch paths | Authentication, token-protected delta RPC, and Storage upload/download flows intentionally use their dedicated online paths rather than the generic REST GET cache. Their offline behavior is covered by local snapshots, queues, and reconnect gates where supported. | Source audit completed for core offline flows; full feature-by-feature Android acceptance remains. |
| Queue replay and idempotency | Existing queue compaction, stable IDs, upsert handling, and primary-key duplicate handling (23505 treated as already applied) are retained. PATCH/DELETE and attendance/document replay still require real reconnect acceptance tests. | Core replay safeguards present; device-level duplicate/conflict tests remain. |
| Supabase usage reduction | Delta sync and Realtime are primary. Pulse fallback now runs only when Realtime is not subscribed: 180 seconds for manager/admin and 300 seconds for teacher. Document counter fallback remains 600 seconds. | Code optimization implemented; actual before/after Supabase usage still requires measurement on live devices. |


| PWA shared-file inbox isolation | Service worker writes shared files into a tenant-keyed IndexedDB database matching the app page's runtime namespace; invalid/missing school keys are rejected. | Implemented on v80; share-target device test remains. |
| Local file snapshot efficiency | Downloaded file bytes remain in the document archive; school snapshot keeps metadata only, avoiding repeated base64 copies. | Implemented and covered by automated regression checks. |
| Realtime fallback efficiency | Realtime subscription suppresses the polling fallback; on channel loss the fallback resumes at 3 minutes for manager/admin and 5 minutes for teacher. | Implemented on v80. |

### Additional implementation completed in this pass
- Changed offline credential identity from role + username to tenant ID + school key + role + username.
- Changed definitive-membership-revocation cleanup so it removes only the credential for the affected school, not another school's same-named account.
- Added automated regression coverage for two schools using the same username and role on one device.
- Added on-demand local caching for school documents when a user opens, downloads, prints, or edits them; the existing UI keeps the same controls and does not bulk-download files.
- Added direct IndexedDB lookup for archived documents so cached bytes are not duplicated in the full school snapshot.
- Fixed successful multi-file upload caching so every selected file, not just the first file, receives its own local archive copy.
- Scoped the PWA shared-file inbox to the validated school key, matching the runtime's tenant-prefixed IndexedDB name.
- Reduced pulse polling and made it idle whenever the Realtime subscription is active; bumped the app release to v80 and service-worker cache to v64.
- Kept the work on feat/offline-first-from-v79-20261216 and draft PR #17. No production Pages publish, main merge, or Supabase schema change was made.



### v82 PWA offline launch and logout handoff fix
- Diagnosis: the logout redirect incorrectly reused the `r18_auth_return=1` marker. The service worker deliberately bypasses its app-shell cache for that marker because it is reserved for secure authentication callbacks. This could leave the logout destination outside the normal offline-shell path.
- Logout now carries the already-validated tenant metadata with a separate `r18_tenant_context=1` marker. The app restores this context before storage activation, while the service worker treats the navigation as a normal school app-shell request.
- In airplane mode, app-shell navigation now checks the same-school CacheStorage immediately rather than waiting for the network timeout. Cache recovery remains restricted to the same school cache prefix.
- No Supabase schema, owner panel, school-link creation, login appearance, or manager/teacher feature behavior was changed. No raw password or session token is added to browser storage.
- Automated contract checks cover logout marker separation, tenant-context restoration, and immediate offline shell fallback. Android airplane-mode testing remains mandatory before claiming full offline readiness.



### v83 offline shell and local-login correction
- Real-device testing of v82 failed: after an online login and logout, tapping the installed app icon without internet still showed the connection page. Therefore v82 did not satisfy the offline-launch requirement.
- Root causes found in source: the service worker install step opened an empty cache but did not guarantee the HTML shell or local Supabase client were stored; additionally, `doLogin()` rejected a missing Supabase client before it reached the offline password verifier.
- v83 now precaches `index.html` and the same-origin `vendor/supabase-js-2.120.0.js` before the new worker activates. If either required asset cannot be stored, the worker install does not falsely complete.
- App-shell navigation is cache-first even if Android reports `navigator.onLine=true` while internet routing is unavailable; the current HTML is refreshed in the background when a connection exists.
- Offline password verification no longer requires a live Supabase JS client; online authentication still requires it. PBKDF2 verifier, device binding, 14-day lease, complete local snapshot and tenant/role matching remain unchanged.
- Automated contracts cover required shell precaching, cache-first navigation and the offline login guard. Real Android tests remain mandatory; no full offline readiness is claimed until the user confirms.

### Remaining implementation and acceptance gates
1. Complete real-device coverage for every manager/teacher screen that must work offline; authentication, delta RPC and Storage endpoints intentionally retain dedicated transport paths.
2. Test the on-demand school-document cache on Android, including offline open/download/print/edit, multiple uploaded files, files over 15 MiB, browser storage quota failures, and documents never opened on that device.
3. Prove queue durability after Android PWA force-close/reopen, including attendance and document upload/delete queues.
4. Verify idempotency and conflict behavior for each queued mutation before automatic replay.
5. Test same-school two-device synchronization and two-school isolation on real devices.
6. Measure Supabase REST/RPC/Realtime reads and writes on the live project after v80; source changes alone cannot prove the actual egress reduction.
7. Confirm the GitHub Pages deployment and app version on the live link; then complete the Android two-device acceptance tests.