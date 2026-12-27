# R18 Local-First data coverage

Release target: `2026.12.27.104.44`

## Required behavior

For each school/account/device scope:

1. First baseline downloads the complete authorized history for that scope.
2. Every downloaded table is persisted in IndexedDB.
3. The snapshot is read back and checked before its cursor is committed.
4. Later app entries read the verified local snapshot. They do not re-download complete tables.
5. The sync journal returns changed record IDs only. The client fetches those rows, merges them into IndexedDB, and advances the cursor only after the snapshot write/read-back succeeds.
6. Delete events remove only the corresponding local row.
7. Pending offline writes and attendance-specific queued operations are protected from remote Delta merges.

## Manager baseline

The manager's school-wide baseline includes:

- Core tables: `sa_users`, `sa_classes`, `sa_students`, `sa_attendance`, `sa_activities`, `sa_evaluations`, `sa_discipline`.
- Table-scoped baseline and Delta: `sa_scores`, `sa_competencies`, `sa_finance`, `sa_student_guidance`, `sa_documents`, `sa_achievements`, `sa_weekly_schedules`, `sa_homework_tasks`, `sa_homework_feedback`, `sa_class_homework`, `sa_class_homework_feedback`, `sa_messages`, `sa_teacher_parent_link_permission`.

The manager baseline is fail-closed: the login refresh does not report success until every role-authorized table has been hydrated and verified. The global cursor starts at the captured server watermark, not zero, so it does not replay the school's entire historical change journal.

## Teacher baseline

Teacher class metadata is restored from its account-scoped IndexedDB snapshot first. The server class-list read is used only when no valid local metadata snapshot exists or the assignment scope changed.

Each class has its own independent baseline and cursor. First access to a class downloads:

- `sa_students`, `sa_attendance`, `sa_activities`, `sa_evaluations`, `sa_discipline`, `sa_documents`
- `sa_achievements`, `sa_weekly_schedules`, `sa_homework_tasks`, `sa_homework_feedback`
- `sa_class_homework`, `sa_class_homework_feedback`
- `sa_scores`, `sa_competencies`, `sa_finance`, `sa_student_guidance`

A returning device restores the class snapshot and uses that class's Delta cursor. A teacher's messages are a separate user-scoped baseline and are retrieved through security-definer RPCs because `sa_messages` has manager-only REST read policies. Those RPCs filter to the current teacher's sent, addressed, or authorized class-chat messages.

## Incremental writes and local persistence

- Table baselines are paginated in 500-row pages to avoid silent Supabase row-limit truncation.
- Table-scoped cursor state is account/role/tenant scoped. Existing valid cursors are preserved when new table baselines are added.
- Manager class lists and document views use the local cache after baseline.
- Weekly schedules, achievements, homework center, classwide homework, student dossier homework, parent-package homework inputs, messages, and urgent notices use local baseline data.
- Row-level mutation responses are merged into IndexedDB. They do not trigger a complete table reread.
- Delta merges check the IndexedDB offline queue and the attendance queue before replacing a local row.

## Deliberate security boundaries / separate workflows

These are not ordinary school-record tables and are not copied into the generic Local-First cache:

- `sa_student_photo_tokens`: authentication/session tokens.
- `sa_shared_inbox_tokens` and `sa_shared_inbox_bootstrap`: separate shared-inbox credentials and bootstrap state.
- `sa_shared_inbox_files`: file-inbox metadata is currently served through its separate token-authenticated Edge Function. It is not part of the generic manager/teacher table baseline in this release.
- `sa_parent_portal_packages`: generated parent packages contain access-token material. The underlying school records are cached; raw package tokens are not copied into the generic cache.
- `sa_sync_changes` and `sa_sync_pulse`: internal synchronization journal/watermark tables.
- `sa_parent_contacts`: this table is referenced by legacy client code but is not present in the current Data-Test schema.

These exclusions are intentional access-control boundaries, not claims that the tables are synchronized by the generic Delta path. The shared-inbox file workflow remains a separate follow-up if it must also become offline-first.

## Database migrations

- `20261227190000_r18_complete_local_first_delta_coverage.sql`
- `20261227200000_r18_teacher_message_local_first_rpc.sql`

Both migrations were applied to the configured R18 Data-Test project after the `r18_backup_20261227` schema backup was created and row counts were checked. No table data was changed by these migrations.
