# People_Nucleus

JazzWorld's people platform: three HR modules, each built by its own team, in one repository.

| Folder | Module | Was | Stack | Live at (OpenShift `people-org` on `ocpv2`) |
|---|---|---|---|---|
| [`Talent_Acquisition/`](Talent_Acquisition/) | Talent System (Nucleus) | `AI-HR-JAZZWORLD/Talent-System` | FastAPI + Next.js | `nucleus-*`: https://people-nucleus.jazz.com.pk |
| [`Offboarding_Buddy/`](Offboarding_Buddy/) | Jazzmin: exit interviews | `AI-HR-JAZZWORLD/Jazzmin` | Node + Prisma, React behind nginx | `jazzmin-*`: https://jazzmin-people-org.apps.ocpv2.jazz.com.pk |
| [`Performance/`](Performance/) | Performance management | `AI-HR-JAZZWORLD/Perf_Mng_L` | FastAPI + Next.js | `perf-*`: https://perf-web-people-org.apps.ocpv2.jazz.com.pk |

Each module keeps its own README, docs and deployment manifests in its folder. Work on a module happens in its folder, through pull requests to `main`.

## Local development

[`compose.yaml`](compose.yaml) runs the platform on one machine (Docker Desktop):

```
docker compose up -d                 # the three databases only
docker compose --profile ta up       # + Talent Acquisition   API http://localhost:8100  web http://localhost:3100
docker compose --profile ob up       # + Offboarding Buddy    API http://localhost:4000  web http://localhost:5173
docker compose --profile voice up    # + Performance's voice demo (see Performance/compose.yaml)
```

| Database | Address (this machine only) | User / password |
|---|---|---|
| Performance | `127.0.0.1:5432` | Performance's roles, from `Performance/backend/db/` |
| Talent Acquisition | `127.0.0.1:5433`, database `nucleus` | `nucleus` / `nucleus-local` |
| Offboarding Buddy | `127.0.0.1:5434`, database `jazzmin` | `jazzmin` / `jazzmin-local` |

Keys for outside services (Anthropic, Anam, ...) stay in each module's own `backend/.env`, which git ignores. The API containers read it when it exists. Offboarding Buddy runs locally without Microsoft sign-in (`EMPLOYEE_SIGN_IN=off`), as in CI. Each module's own README still describes running it without Docker.

## CI/CD

All workflows live in [`.github/workflows/`](.github/workflows/). GitHub only reads that folder at the repository root.

```
PR / push ──► ci.yml
               ├─ changes        which modules the commit touches (docs, .md, .docx don't count)
               ├─ secret-scan    gitleaks over the new commits (security-secrets.yml)
               ├─ lint-workflows actionlint (.github/actionlint.yaml)
               ├─ ta-ci    ─┐
               ├─ ob-ci    ─┤ only for the modules that changed
               ├─ perf-ci  ─┘
               ├─ CI passed      ◄── the one required check on main
               └─ push to main, per changed module whose checks passed:
                   ta-deploy    in-cluster build (oc start-build)    runner `nucleus-ta`
                   ob-deploy    ghcr.io image → deploy-from-ghcr.sh  runner `nucleus-ta`, own service account
                   perf-deploy  ghcr.io image → deploy.sh            runner `jazz-openshift`
```

| Workflow | What it does |
|---|---|
| `ci.yml` | Entry point for every PR and push: decides which modules to check and deploy. |
| `ta-ci.yml` | Talent Acquisition: npm and pip audits, security-regression, VAPT and shared-rate-limit suites. |
| `ob-ci.yml` | Offboarding Buddy: backend tests and frontend build, then a full container smoke test. Publishes `ghcr.io/ai-hr-jazzworld/jazzmin-{api,web}:sha-<commit>` on pushes, and also `:latest` on main. |
| `perf-ci.yml` + `perf-e2e.yml` | Performance: ruff, alembic, pytest, OpenAPI drift, web lint/typecheck/unit, and Playwright smoke tests. |
| `ta-deploy.yml`, `ob-deploy.yml`, `perf-deploy.yml` | Deploy one module. These are called by `ci.yml`, or run by hand with **Actions → Run workflow**. That covers redeploys, an earlier commit, or `rollback` for Offboarding Buddy. |
| `perf-e2e-full.yml` | Performance: the full browser suite, nightly when `Performance/` changed. |
| `ta-images.yml` | Talent Acquisition: builds its images on GitHub and publishes `ghcr.io/ai-hr-jazzworld/nucleus-{api,web}:sha-<commit>`. Run by hand while on trial; deploys still build in the cluster. |
| `security.yml` | Weekly: a full-history secret scan and dependency audits for all modules. |
| `sonar.yml` | SonarQube analysis of the whole repository (`sonar-project.properties`) on every push to main, or by hand. It runs on the scan-only runner `people-nucleus-sonar` ([`deploy/openshift/sonar-runner/`](deploy/openshift/sonar-runner/)). |

How it fits together:
- **Modules deploy independently.** Each has its own concurrency group, so two modules can deploy at the same time, but one module never deploys twice at once. Each has its own GitHub Environment holding its secrets: `ta-prod`, `ob-prod` and `perf-test`.
- **Runners.** The cluster API is private, so deploy jobs run on self-hosted runners inside `people-org`. Pull-request jobs never run there. The Sonar scan has its own runner there, with no rights in the cluster, because Sonar is on Jazz's private network.
- **Secret scanning.** Reviewed false positives are recorded in `.gitleaks.toml` and `.gitleaksignore`.
- **Dependencies.** Dependabot covers every module (`.github/dependabot.yml`).

## Nucleus: one product, one assistant

The three modules are being joined into one product, Nucleus, behind one assistant, Alex. Each module keeps its own backend, data and access rules. The design and its decisions are in [`docs/`](docs/):

- [`docs/nucleus-architecture.md`](docs/nucleus-architecture.md): how the hub and the modules fit together, and the build order.
- [`docs/decisions.md`](docs/decisions.md): the owner's decisions that cover more than one module.
- [`docs/api-conventions.md`](docs/api-conventions.md): how every module names and serves its API.
- [`docs/alex.md`](docs/alex.md): the assistant's name, voice and rules.
