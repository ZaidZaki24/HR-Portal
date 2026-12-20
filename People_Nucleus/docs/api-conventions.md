# API conventions

How every Nucleus module names and serves its API. Decided by the owner (N-7, `docs/decisions.md`). This file is the rule; each module's own contract file (for Performance, `Performance/docs/api_contract.md`) lists its endpoints.

## Addresses

```
https://<host>/<module>/api/v1/<resource>
```

| Module | Public prefix | Inside the module (what its FastAPI app serves) |
|---|---|---|
| Hub (Nucleus home, Alex orchestrator) | `/hub/api/v1/...` | `/api/v1/...` |
| Talent Acquisition | `/ta/api/v1/...` | `/api/v1/...` |
| Performance | `/performance/api/v1/...` | `/api/v1/...` |

- **One host.** Pages and APIs of every module share one host, so sign-in cookies, CSP and CORS stay simple. Cookies are scoped to the module's path (`Path=/ta`, `Path=/performance`), so a module never receives another module's session.
- **The prefix belongs to the gateway.** The router (OpenShift route in production, the nginx gateway in `compose` for development) strips or keeps the module prefix. A module's code and tests only know `/api/v1`. That keeps Performance's routes and tests as they are.
- **Pages** live under the module's own prefix: `/ta/...`, `/performance/...`. The hub's pages are at `/`.
- **Hard cut-over (N-7).** Old addresses stop working when the new ones go live. No redirects, no double-serving. Callers that break are fixed afterwards.

## Naming

- **Resources are plural nouns in kebab-case:** `/candidates`, `/job-requisitions`, `/check-ins`. No verbs, no file extensions, no trailing slash.
- **IDs go in the path:** `/candidates/{candidate_id}`. Query strings carry filters, sorting and paging only.
- **Nest at most one level:** `/jobs/{job_id}/applications`. Deeper than that, give the child its own top-level resource and filter by parent: `/applications?job_id=...`.
- **Methods:**
  - `GET` reads and never changes anything.
  - `POST` creates, or runs an action.
  - `PUT` replaces, `PATCH` changes some fields, `DELETE` removes.
- **Actions** that are not plain create/update/delete are `POST /<resource>/{id}/<action>` with a kebab-case verb: `POST /offers/{offer_id}/withdraw`.
- **JSON** field names are `snake_case`. Dates are ISO 8601 in UTC (`2026-11-18T07:05:00Z`); a calendar date alone is `2026-11-18`.
- **Lists** take `limit` and `cursor` and return the next cursor. A module keeps its existing envelope until its own migration says otherwise.

## Errors

Every error is `application/problem+json` (RFC 9457): `type`, `title`, `status`, `detail`, and a stable `code` that callers can match on (`card_not_found`, `agent_off`). Performance already does this (`platform/problems.py`). Talent Acquisition moves to it in a second step, after its addresses (N-7); until then its older error shape is documented in its own contract.

Errors never carry personal data, SQL, stack traces or secrets.

## Sign-in and sessions

Each module keeps its own sign-in and its own access model (N-3). The conventions here do not unify them:

- Talent Acquisition: an HttpOnly session cookie plus the `X-Requested-With` header on writes.
- Performance: its own session, and `Idempotency-Key` on writes.
- A module's session cookie is never read by another module, and the hub never forwards one module's session to another.

## The assistant's endpoints

Every module that Alex can work with serves two reserved resources under its own prefix (proposed, confirmed before they are built; see `docs/nucleus-architecture.md`):

- `GET /<module>/api/v1/alex/capabilities`: the pages and actions this person may use in the module, each tagged `open`, `prefill` or `confirm`.
- `POST /<module>/api/v1/alex/ask`: a read-only question, answered by the module's own Alex as the signed-in person, as labelled blocks.

Neither returns anything the person could not already read in the module. Neither changes data.

## Checks in CI

Each module gets a route-convention test that fails the build when a route breaks these rules (a verb in a path, a path that is not plural kebab-case, nesting deeper than one level, a missing `/api/v1`). It runs with the module's own tests. Talent Acquisition's arrives with its address change; Performance already starts from `/api/v1`.
