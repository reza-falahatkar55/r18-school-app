# R18 School Application

**This repository is the single source of truth for the shared R18 school application.**

- Canonical code: `main` in this repository.
- Live shared application: https://reza-falahatkar55.github.io/r18-school-app/
- Production publishing: `.github/workflows/pages.yml`, on pushes to `main` after regression tests pass.
- School runtime, PWA shell, tenant-aware browser storage, offline queues, Delta synchronization, application tests, and school-runtime Supabase migrations/functions are maintained here.
- Every school uses the same published application. A school link supplies validated tenant context; it does not create a separate codebase or build.
- Changes must go through a pull request, pass all regression workflows, and be verified after deployment.

## Repository boundaries

`reza-falahatkar55/master-school-3mode-ha-2026` is the private platform/owner-console workspace and historical source bundle. Its duplicated root-level school-app files are not authoritative for the live browser application. Do not copy an old root file from that repository over this application. The active owner-console/control-plane components remain separately maintained in their designated workspace and must not be mixed into the public school-app deployment.

The commercial project `dastyar-smart-learning` is unrelated and must remain completely separate.

See [R18 source-of-truth and component boundaries](docs/R18-SOURCE-OF-TRUTH.md) before changing code, migrations, deployment, or tenant storage.
