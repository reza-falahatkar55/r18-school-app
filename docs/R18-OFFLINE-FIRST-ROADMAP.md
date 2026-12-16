# R18 Offline-First Implementation Roadmap

Status: IN PROGRESS — source baseline aligned, encrypted database backup completed, offline-login and reconnect-validation milestones implemented on a draft branch; no production merge or publish.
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
