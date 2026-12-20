# Database tests

Two suites, covering two different ways the tenant boundary can fail.

`isolation.sql` proves the **policies** are right — that Postgres refuses the
queries it should refuse. `tenant-context.mjs` proves the **application sets
those policies up correctly**, which is a separate problem and the one more
likely to bite in production, because it produces no error when it goes wrong.

---

## 1. `isolation.sql` — are the policies correct?

Run it against a scratch database as `ascend_app` — never as the owner or a
superuser, since both bypass or alter RLS evaluation and the test would pass
for the wrong reason.

```sh
createdb ascend_test
psql -d ascend_test -f db/init/00-bootstrap.sql
DATABASE_ADMIN_URL=postgresql://ascend@localhost/ascend_test npm run db:migrate
psql -U ascend_app -d ascend_test -f db/test/isolation.sql
```

What it proves:

1. A query with no tenant context **errors** rather than returning every row.
2. Each tenant sees exactly its own rows.
3. A write naming another tenant is rejected by the policy's `WITH CHECK`.
4. A plan cannot be created from an unscored diagnostic.
5. A checkpoint run cannot stand in for a diagnostic.
6. Another tenant's diagnostic is invisible — the error is "does not exist",
   so the existence of the other tenant's data does not leak.
7. An approved blueprint cannot exist without a human approver.
8. Every table in `public` has RLS enabled **and forced**.

Number 8 is the one to keep an eye on: a table added in a later migration
without being listed in the RLS loop fails this check, which is the point.
It has no exception list, and it should never grow one — the migration ledger
lives in `ascend_meta` rather than `public` specifically so that this query
can stay absolute.

---

## 2. `tenant-context.mjs` — does the app scope its connections?

```sh
npm run db:test
```

`DATABASE_URL` must point at the scratch database as `ascend_app`.

This is the suite that guards against the failure mode RLS-with-pooling is
famous for. Pooled connections are reused between requests. A session-level
`SET app.tenant_id` outlives the request that set it, so the next request to
borrow that connection inherits the previous tenant and reads their rows —
no exception, no log line, one client quietly seeing another's people.

The pool is pinned to **size 1** for the run, so every transaction reuses the
same physical connection. That is the worst case, and it is what a saturated
production pool converges on.

What it proves:

1. Two tenants querying the same table each see only their own rows.
2. The tenant setting does **not** survive its transaction — a query that
   escapes `withTenant` raises `app.tenant_id is not set` rather than
   returning the previous request's tenant's data.
3. Four interleaved transactions on one connection do not cross over.
4. A throw inside `withTenant` rolls back everything the callback wrote.
5. `withTenant` rejects a non-UUID before it reaches the database.
6. `one()` throws on an ambiguous result instead of returning the first row.
7. A sealed connector credential is bound to its tenant: it does not contain
   its plaintext, it does not open for another tenant, and it does not open
   after a single flipped bit.
8. `health()` reports the database as reachable, migrated, pgvector-equipped,
   and with zero unprotected tables.
9. The application role cannot `DELETE FROM tenant` — deleting a client is
   not an operation the running app can perform, even in a platform-admin
   transaction.

Assertion 2 is the reason this file exists. If it ever fails, do not ship.

### Why it needs those node flags

`npm run db:test` runs plain Node against the app's TypeScript modules:

- `--experimental-strip-types` runs the `.ts` files directly.
- `--conditions=react-server` makes `import "server-only"` resolve to its
  empty stub instead of the module that throws.
- `--import ./db/test/register-ts.mjs` installs a resolver hook so Node
  follows the extensionless relative imports (`./config`) that the Next.js
  bundler expects.
