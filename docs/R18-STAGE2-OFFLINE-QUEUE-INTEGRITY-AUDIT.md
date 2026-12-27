# R18 Stage 2 — Offline Queue Integrity Audit

Date: 2026-12-27
Base release: 2026.12.27.104.44
Base commit: 047cb5890c5cee70ec6bea8464f4ea762116be44
Branch: feature/stage2-offline-queue-integrity-20261227

## Scope and safety boundary

This stage audits durable offline writes, duplicate prevention, reconnect behavior, and multi-device conflict handling. It does not change login/logout, teacher class switching, authentication, school routing, owner panel, or existing database data.

No application code or database schema has been changed in this audit branch.

## Verified existing protections

- The generic offline write queue uses IndexedDB stores `queue` and `sync_queue`; writes are committed on IndexedDB transaction completion, and queued items are read back with `getAll()`.
- Generic queued inserts/patches/deletes retain operation metadata and are replayed in creation order.
- Delta application checks queued writes and pending attendance edits before replacing cached rows, preserving local pending changes.
- Attendance queue writes use tenant-scoped REST operations. Upserts use conflict target `tenant_id,id`, matching the online save conflict target.
- Attendance queue items are not removed merely because POST/DELETE returned success. The flusher performs an independent server GET read-back and only finalizes snapshots that match the expected server state.
- Queue finalization compares exact snapshots against the current queue, so a newer same-class/date edit made while an older request is in flight remains pending.
- Attendance delete tombstones are retained on server failure and are removed only after independent read-back confirms absence.
- Reconnect retry is gated by offline-session validation, uses bounded retry/backoff, and stops when the queue is empty.
- Existing CI after release 104.44 completed successfully: Pages deploy and regression workflow both concluded success.

## Gaps requiring a separate implementation and tests

### A. Attendance queue persistence

The dedicated attendance queue `dastyar_pending_attendance_v1` is currently stored in localStorage, not in the existing IndexedDB queue. This is weaker than the generic IndexedDB queue under browser storage pressure and large queues. A migration to IndexedDB must be additive and backward-compatible:
1. Read and validate legacy localStorage queue.
2. Persist each item in a tenant-scoped IndexedDB store.
3. Read back and verify the full migrated queue.
4. Only then mark migration complete; never delete the legacy copy before verification.
5. Keep old readers/writers compatible during rollout and prevent dual-flush races.
6. Test quota failure, malformed legacy JSON, browser restart, two tabs, and interrupted migration.

### B. Multi-device conflict resolution

The current attendance schema has no `updated_at`, revision, or server-generated version column. The inspected test database has a unique key on `(tenant_id, student_id, class_id, date)`, plus a primary key on `(tenant_id,id)`; this prevents duplicate logical rows but does not identify which device's edit is newer.

The current upsert is therefore idempotent for duplicate delivery, but it is not a conflict-resolution protocol. A stale offline device can overwrite a newer value from another device. Choosing last-write-wins, first-write-wins, or manual conflict review is a product/data policy decision and cannot safely be guessed in code.

### C. Required validation before implementation

- Confirm the exact production R18 project and inspect its `sa_attendance` schema/indexes/triggers read-only. The production project metadata lookup must be unambiguous; do not infer production from the test project.
- Agree on a deterministic conflict policy for two devices editing the same student/class/date while offline.
- Design an additive server revision mechanism with backward-compatible reads/writes; no migration is allowed until tested on the R18 data-test project and backed up.
- Add executable tests for same-key duplicate replay, out-of-order delivery, stale-device conflict, same-device concurrent tabs, tenant mismatch, deletion-vs-upsert ordering, and interrupted IndexedDB migration.
- Preserve the existing read-back confirmation and queue-retention behavior.

## Release gate

Do not merge or deploy application changes for Stage 2 until the IndexedDB migration and conflict protocol have tests proving that:
- pending operations survive reload/restart;
- no unverified operation is removed;
- newer local edits are never discarded by older in-flight work;
- duplicate replay does not create duplicate attendance rows;
- one tenant cannot flush another tenant's queue;
- concurrent device edits follow the explicitly approved conflict policy;
- teacher login/logout/class-switch regression tests remain green.

This audit intentionally stops before risky schema or queue changes. The next implementation should be split into two independently testable PRs: (1) verified localStorage-to-IndexedDB attendance queue migration; (2) additive server revision/conflict protocol after the conflict policy is fixed.
