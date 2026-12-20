/* ==================================================================== *
 * Does the tenant boundary hold when a connection pool is involved?
 *
 *   node --conditions=react-server --experimental-strip-types \
 *        db/test/tenant-context.mjs
 *
 * db/test/isolation.sql proves the RLS policies are right. This proves the
 * application layer sets them up correctly — a different failure, and the
 * more likely one in production, because it does not look like a bug. A
 * session-level `SET app.tenant_id` leaks to whoever borrows the connection
 * next, and the symptom is one client quietly seeing another client's
 * people, with no error raised anywhere.
 *
 * The pool is deliberately sized at 1 so every transaction reuses the same
 * physical connection. That is the worst case, and it is what a saturated
 * production pool converges on.
 * ==================================================================== */

process.env.DATABASE_URL ??= "postgresql://ascend_app:ascend_app_dev_password@localhost:5432/ascend";
process.env.DATABASE_POOL_MAX = "1";
process.env.SECRETS_KEY ??= "Zm9yLXRlc3RzLW9ubHktMzItYnl0ZXMtb2Yta2V5ISE=";

const { withTenant, asPlatformAdmin, closePool, health } = await import(
  "../../src/lib/server/db.ts"
);
const { seal, open, sealJSON, openJSON, maskedHint } = await import(
  "../../src/lib/server/secrets.ts"
);

const JAZZ = "11111111-1111-1111-1111-111111111111";
const ACME = "22222222-2222-2222-2222-222222222222";

let passed = 0;
let failed = 0;

function check(label, condition, detail = "") {
  if (condition) {
    passed++;
    console.log(`  ok    ${label}`);
  } else {
    failed++;
    console.log(`  FAIL  ${label}${detail ? ` — ${detail}` : ""}`);
  }
}

async function expectThrow(label, fn, matcher) {
  try {
    await fn();
    check(label, false, "expected a rejection, got success");
  } catch (error) {
    const message = error.message ?? String(error);
    check(label, matcher.test(message), `message was: ${message}`);
  }
}

/* --------------------------------------------------------------- */

console.log("\n=== Seed ===");
// Idempotent: the fixture uses fixed UUIDs so the suite can be re-run
// without a teardown that the app role is not permitted to perform.
await asPlatformAdmin("test seed", (q) =>
  q.query(
    `INSERT INTO tenant (id, slug, name)
     VALUES ($1, 'jazz-test', 'JazzWorld'), ($2, 'acme-test', 'Acme Corp')
     ON CONFLICT (id) DO NOTHING`,
    [JAZZ, ACME],
  ),
);
for (const [tenant, email, name] of [
  [JAZZ, "a@jazz.com", "Jazz Learner"],
  [ACME, "b@acme.com", "Acme Learner"],
]) {
  await withTenant(tenant, (q) =>
    q.query(`DELETE FROM app_user WHERE tenant_id = $1`, [tenant]).then(() =>
      q.query(
        `INSERT INTO app_user (tenant_id, email, name, role) VALUES ($1, $2, $3, 'learner')`,
        [tenant, email, name],
      ),
    ),
  );
}
console.log("  seeded two tenants, one user each");

console.log("\n=== 1. Each tenant sees only its own rows ===");
const jazzRows = await withTenant(JAZZ, (q) => q.query(`SELECT email FROM app_user`));
const acmeRows = await withTenant(ACME, (q) => q.query(`SELECT email FROM app_user`));
check("Jazz sees exactly its own user", jazzRows.length === 1 && jazzRows[0].email === "a@jazz.com",
  JSON.stringify(jazzRows));
check("Acme sees exactly its own user", acmeRows.length === 1 && acmeRows[0].email === "b@acme.com",
  JSON.stringify(acmeRows));

console.log("\n=== 2. The tenant setting does not survive the transaction ===");
console.log("      (pool size 1 — this is the same physical connection)");
await expectThrow(
  "a query outside withTenant is refused, not silently scoped",
  () =>
    asPlatformAdmin("probe", async (q) => {
      // Clear the flags the helper just set, then query as the app would
      // if it had escaped the wrapper.
      await q.query(`SELECT set_config('app.platform_admin', '', true)`);
      await q.query(`SELECT set_config('app.tenant_id', '', true)`);
      await q.query(`SELECT count(*) FROM app_user`);
    }),
  /app\.tenant_id is not set/,
);

console.log("\n=== 3. Interleaved tenants on one connection do not cross ===");
const interleaved = await Promise.all([
  withTenant(JAZZ, (q) => q.query(`SELECT email FROM app_user`)),
  withTenant(ACME, (q) => q.query(`SELECT email FROM app_user`)),
  withTenant(JAZZ, (q) => q.query(`SELECT email FROM app_user`)),
  withTenant(ACME, (q) => q.query(`SELECT email FROM app_user`)),
]);
check(
  "four concurrent transactions each saw only their own tenant",
  interleaved[0][0].email === "a@jazz.com" &&
    interleaved[1][0].email === "b@acme.com" &&
    interleaved[2][0].email === "a@jazz.com" &&
    interleaved[3][0].email === "b@acme.com" &&
    interleaved.every((rows) => rows.length === 1),
  JSON.stringify(interleaved),
);

console.log("\n=== 4. A throw inside withTenant rolls the whole thing back ===");
await expectThrow(
  "the callback's error propagates",
  () =>
    withTenant(JAZZ, async (q) => {
      await q.query(
        `INSERT INTO app_user (tenant_id, email, name) VALUES ($1, 'rollback@jazz.com', 'Should Vanish')`,
        [JAZZ],
      );
      throw new Error("deliberate failure after a write");
    }),
  /deliberate failure/,
);
const afterRollback = await withTenant(JAZZ, (q) =>
  q.query(`SELECT email FROM app_user WHERE email = 'rollback@jazz.com'`),
);
check("the write was rolled back", afterRollback.length === 0, JSON.stringify(afterRollback));

console.log("\n=== 5. withTenant rejects anything that is not a tenant UUID ===");
await expectThrow(
  "a slug is refused before it reaches the database",
  () => withTenant("jazz", (q) => q.query("SELECT 1")),
  /expects a tenant UUID/,
);

console.log("\n=== 6. one() refuses an ambiguous result ===");
await withTenant(JAZZ, async (q) => {
  const single = await q.one(`SELECT email FROM app_user`);
  check("one() returns the single row", single?.email === "a@jazz.com");
  const missing = await q.one(`SELECT email FROM app_user WHERE email = 'nobody@x.com'`);
  check("one() returns null for no match", missing === null);
});
await expectThrow(
  "one() throws rather than silently returning the first of many",
  () => withTenant(JAZZ, (q) => q.one(`SELECT * FROM (VALUES (1),(2)) AS t(n)`)),
  /Expected at most one row/,
);

console.log("\n=== 7. Sealed credentials are bound to their tenant ===");
const sealed = seal("coursera-live-key-abc123", JAZZ);
check("a sealed blob is bytes, not text", Buffer.isBuffer(sealed));
check("it does not contain the plaintext", !sealed.toString("latin1").includes("coursera"));
check("it opens for the tenant it was sealed for", open(sealed, JAZZ) === "coursera-live-key-abc123");
try {
  open(sealed, ACME);
  check("another tenant cannot open it", false, "it opened");
} catch (error) {
  check("another tenant cannot open it", /Could not open a sealed credential/.test(error.message));
}
const tampered = Buffer.from(sealed);
tampered[tampered.length - 1] ^= 0xff;
try {
  open(tampered, JAZZ);
  check("a tampered blob does not open", false, "it opened");
} catch (error) {
  check("a tampered blob does not open", /Could not open a sealed credential/.test(error.message));
}
const roundTrip = openJSON(sealJSON({ clientId: "abc", clientSecret: "shh" }, ACME), ACME);
check("JSON round-trips", roundTrip.clientSecret === "shh");
check("the admin hint reveals only the last four", maskedHint("coursera-live-key-abc123") === "••••c123");

console.log("\n=== 8. Health reports a safe database ===");
const state = await health();
check("reachable", state.reachable, state.error);
check("pgvector installed", state.vectorExtension);
check("migrations recorded", state.migrationsApplied.includes("001_core.sql"),
  JSON.stringify(state.migrationsApplied));
check(
  "no public table is missing forced RLS",
  state.unprotectedTables.length === 0,
  state.unprotectedTables.join(", "),
);

console.log("\n=== 9. The application cannot delete a client ===");
await expectThrow(
  "DELETE ON tenant is not granted to ascend_app, even as platform admin",
  () =>
    asPlatformAdmin("probe", (q) =>
      q.query(`DELETE FROM tenant WHERE id = $1`, [JAZZ]),
    ),
  /permission denied for table tenant/,
);

/* --------------------------------------------------------------- */

// Only the users are removed; the two fixture tenants are left in place,
// which is why the seed above is written to be idempotent.
for (const tenant of [JAZZ, ACME]) {
  await withTenant(tenant, (q) =>
    q.query(`DELETE FROM app_user WHERE tenant_id = $1`, [tenant]),
  );
}
await closePool();

console.log(`\n${passed} passed, ${failed} failed\n`);
process.exit(failed === 0 ? 0 : 1);
