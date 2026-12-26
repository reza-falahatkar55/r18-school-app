# R18 Teacher Per-Class Local-First Sync

## Intended behavior
- Teacher login validates the assigned class list only. It does not download all assigned-class records.
- The first online opening of a class captures a server change-log watermark, downloads only that class's supported sync tables, persists a class/account/tenant-scoped IndexedDB snapshot, reads it back, and only then stores that class cursor.
- Later opens restore that class snapshot and request only Delta events after that class cursor.
- A newly assigned class has no cursor and receives its own first baseline. Existing class cursors are not reset when the assigned class list changes.
- Each device has its own IndexedDB and local cursors.
- Manager/school-wide sync remains on the existing path.

## Current class baseline coverage
The per-class baseline currently covers the tables already represented by the school sync journal and cache:
`sa_students`, `sa_attendance`, `sa_activities`, `sa_evaluations`, `sa_discipline`, `sa_scores`, `sa_competencies`, `sa_finance`, `sa_student_guidance`, and class-linked `sa_documents`.

Teacher Delta is served by:
- `get_sa_sync_class_watermark(token, class_id)`
- `get_sa_sync_changes_by_class(token, class_id, cursor, limit)`

Both RPCs require a live teacher token and verify exact class membership. The returned event stream is filtered by `scope_class_ids`.

## Important deployment gate
The SQL migration in this PR is not applied to any database by CI. It must be applied and verified on the R18 Data-Test project before the app code can be deployed. The production/control project is not changed by this PR.

## Integrity rules
- Watermark is captured before baseline queries to avoid gaps; events committed during the baseline are replayed after the baseline.
- Snapshot write and read-back must succeed before baseline cursor is stored.
- Each Delta page is applied, persisted and read back before that class cursor advances.
- Failed query, stale session, wrong-class row, or IndexedDB failure leaves the prior cursor unchanged.
- No local snapshot, offline queue, pending attendance, or manager-wide dataset is intentionally deleted.
- Teacher logout/session/server-probe code is not modified.
