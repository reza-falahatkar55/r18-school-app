# R18 Offline-First Implementation Roadmap

Status: IN PROGRESS — baseline alignment and backup completed; implementation not yet started.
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
- First login on a device requires internet. Offline login is only for a device that has previously completed an online login and has a locally available, bounded, device-scoped offline credential/session.
- Never store raw passwords, service-role keys, or privileged secrets in browser storage.
- Every local record, cache entry, queue item, and file must be scoped to tenant + user/device context. Switching schools must not mix caches.
- Reconnect must validate current user/tenant status and stop offline privileges when the bounded offline lease expires.
- Prefer local snapshot + incremental/delta sync; avoid polling and repeated full-table reads.

## Work phases
1. Inspect and compare the complete v79 live source with the private mother source, including app shell, login, owner/admin/teacher flows, service worker, offline cache, queues, file storage, and school routing.
2. Keep v79 as the working branch baseline. Record the mother-repo features missing from v79 in a feature-by-feature compatibility matrix. Do not copy code until the surrounding contracts are understood.
3. Verify backup/restore coverage for both Git repositories and both R18 Supabase projects. Keep database data backups separate from Git source backups.
4. Define device-bound offline session/lease and tenant-scoped local storage. Do not weaken existing auth/RLS.
5. Make app shell and required static dependencies reliably available offline, with a safe cache warm-up that does not slow online startup.
6. Make eligible manager/teacher screens read from a tenant-scoped local snapshot; explicitly classify operations that remain online-only.
7. Make offline writes durable in IndexedDB, idempotent, retryable, and conflict-aware; preserve queue on app close/restart.
8. Implement incremental sync using existing change-log/watermark mechanisms only after their actual schema, auth scope, and use by v79 are verified.
9. Handle files explicitly: previously downloaded files available offline; new uploads queued locally and sent after reconnect; show pending/failed state.
10. Verify: first online login; same-device offline login; server-down behavior; lease expiry/revocation on reconnect; queue durability; no duplicate writes; conflicts; file availability; two devices in one school; strict isolation across two schools; owner panel unchanged; measure Supabase reads/writes before and after.
11. Publish only after all automated checks and manual acceptance tests pass. Confirm deployed release metadata separately from on-device cache update.

## Current baseline observations (read-only)
- Public Pages release is v79 (2026.12.16.79), commit e2d579d688499060be7cf7611acf35d3f0f56f6e.
- Public Pages service worker cache key is currently dastyar-shell-<school-id>-v63; assets are cached lazily after requests, not fully pre-cached.
- Private mother main is an older snapshot at commit 0506c820981f2a5f2994d13d4bd56049e7394935; its source-import/version.json reports 2026.10.28.54. It must not be used as a whole-app replacement for v79.
- The mother app has IndexedDB-backed DastyarOffline queue, local snapshot restore, local-only mode, and a manual offline teacher-pack export/import path. These are candidate capabilities to compare and selectively port.
- The current live app's offline behavior is partial; first login still requires network, and not all data reads/writes are offline-first.
- The private mother repository contains an incremental sync change-log migration. Its RPC/table contract must be checked against the live v79 schema and client before reuse; do not assume the migration is safe to apply as-is.
- Supabase projects: Dastyar-R18 (drxvglbpcfdyunowhkkw, control plane) and Dastyar-R18-Data-Test (svuvynvbvyerlnjbljbm, school data plane). Migration histories were inspected read-only.

## Backups
- Live repository backup branch: backup/pre-offline-first-20261216 at v79 commit e2d579d688499060be7cf7611acf35d3f0f56f6e.
- Private mother repository backup branch: backup/pre-offline-first-20261216 at commit 0506c820981f2a5f2994d13d4bd56049e7394935.
- Live-repo working branch: feat/offline-first-from-v79-20261216, created from v79.
- Mother-repo reference branch: feat/r18-offline-first-20261216; it contains this roadmap, not application-code changes.
- Encrypted logical database backup completed successfully in GitHub Actions run 49822526151. Artifact: supabase-encrypted-backups-49822526151, ID 17013250101, SHA-256 d05142d976b7d64134b9a595738b532a05b92493a561931daae57496c298ac73, expires 2026-12-23. It contains database schema/data/roles and Auth/Storage database metadata for both R18 projects. It does not include binary objects stored in Supabase Storage buckets; those require a separate object backup if they are in scope.
- The backup artifact was uploaded successfully. It has not yet been restored into a separate database, so restore integrity is not claimed.
- Git backup branches are persistent source checkpoints; database artifact is encrypted and temporary (7-day retention), so it must be downloaded and stored securely by the owner.

## Release gate
No production database migration, main-branch merge, or Pages publish until the v79-based diff is reviewed, automated checks pass, tenant-isolation checks pass, and the backup artifact is preserved. If any test cannot be executed, report it explicitly and do not claim complete offline support.
