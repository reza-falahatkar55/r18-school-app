# R18 source of truth and component boundaries

Last reconciled: 2026-12-26.

## 1. Shared school application

The canonical source for the live multi-school browser application is:

- Repository: `reza-falahatkar55/r18-school-app`
- Branch: `main`
- Live URL: `https://reza-falahatkar55.github.io/r18-school-app/`
- Deployment: GitHub Pages workflow `.github/workflows/pages.yml`
- App shell and runtime: root application files plus `master-package/runtime/`
- Automated regression contracts: `tests/`

The repository's `main` branch is the only place where shared school-app behavior is changed. The deployed Pages artifact is assembled from the reviewed files in this repository. A successful pull-request build is not a production deployment; production deployment happens only after a merge to `main`.

## 2. Component boundaries

| Component | Authoritative location | Rule |
|---|---|---|
| Shared school PWA and browser runtime | `r18-school-app/main` | All schools consume the same build and shared code. |
| School PWA shell, service worker, tenant-aware storage runtime | `r18-school-app/main` | Keep tenant context and IndexedDB namespace isolation intact. |
| School runtime migrations and Edge Functions present in this repository | `r18-school-app/supabase` | Changes require explicit schema/function review and tests. |
| Private platform owner console and control-plane source | `master-school-3mode-ha-2026/owner-console` and `control-plane` | Keep separate from the public school-app artifact. |
| Historical duplicate school-app files in the private workspace root | `master-school-3mode-ha-2026/` root | Reference/archive only; never copy over the live app or deploy from this root. |
| Commercial EdTech project | `dastyar-smart-learning` | Completely separate project, repository, data, and access. |

If a component's ownership is unclear, stop before editing it and inspect its runtime references and deployment workflow. Do not infer ownership from a filename or repository name.

## 3. Local-first synchronization contract

For each device, school, account, role, and assigned-class scope:

1. First successful online hydration downloads the authorized baseline and stores it in IndexedDB.
2. A baseline or table is not marked complete until the stored snapshot is read back and verified.
3. Later logins load the local snapshot first and use scoped Delta to receive inserts, updates, and tombstones only.
4. A missing, corrupt, incomplete, or scope-mismatched snapshot/cursor triggers safe rehydration; a transient Delta failure does not authorize a full-table reload.
5. Logout invalidates the active auth generation and class context but preserves the school snapshot, sync cursors, and pending write queues.
6. Offline writes remain queued until the server confirms them. Advancing a cursor before durable local persistence is prohibited.
7. Responses from an old account, tenant, role, class scope, or auth generation must never update the current cache or UI.

Feature-specific data that is intentionally fetched on demand remains lazy. The core baseline and the four table-scoped datasets (`sa_scores`, `sa_competencies`, `sa_finance`, `sa_student_guidance`) are hydrated on first successful baseline for that device. A table is never re-downloaded in full after it has a verified local hydration marker; subsequent changes use its own cursor.

## 4. Change and release gates

- Create a backup ref before material changes.
- Make focused changes on a branch and open a pull request.
- Run all `node --test tests/*.test.mjs` contracts and the dedicated optimization/PWA workflows.
- Do not change Auth, RLS, schema, Edge Functions, server probes, or storage policies as a side effect of a client cache optimization.
- Merge only after all required checks pass.
- Verify the main commit, Pages deployment run, `version.json`, app release marker, and service-worker cache version.
- Never claim lower Supabase usage without comparing server-side request/byte evidence for cold-start and returning-device scenarios.
- Preserve rollback refs and existing offline data; never clear IndexedDB or pending queues as a workaround.

## 5. Historical private workspace

The private repository `master-school-3mode-ha-2026` may retain owner-console, control-plane, transfer, and historical source material. Its duplicated root-level browser-app files are not a second live application and must not be treated as an alternate source of truth. No branch, service, migration, or file is deleted merely to make the repository layout look cleaner.
