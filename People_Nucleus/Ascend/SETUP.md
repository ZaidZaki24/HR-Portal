# Running Ascend

Ascend is multi-tenant: one deployment, one database, many client
organisations. JazzWorld is one tenant among several. That shapes almost
every decision below, and it is the reason two questions have to be kept
apart from the start:

| Whose credential? | Where it goes | Scope |
| --- | --- | --- |
| **Yours** — AWS keys for Bedrock | `.env.local` | One set, whole platform |
| **Yours** — Postgres, Redis, MinIO, `AUTH_SECRET`, `SECRETS_KEY` | `.env.local` | One set, whole platform |
| **A client's** — Coursera, Udemy, Pluralsight, LinkedIn Learning | Admin console → **Content sources**, sealed into the database | One set *per tenant* |

A client's library key never goes in `.env.local`. Putting it there would
share one client's paid licence with every other client on the platform.

---

## Where the AWS keys go

`.env.local` — **not** `.env.example`, which is the committed template and
must stay blank:

```bash
AWS_ACCESS_KEY_ID=AKIA...
AWS_SECRET_ACCESS_KEY=...
AWS_REGION=ap-southeast-2
```

That is the whole answer. Everything AI in this platform — generating a
diagnostic from a blueprint, scoring it per sub-skill, assembling a plan,
ranking crawled content, turning an HR question into a chart — runs through
Amazon Bedrock on **your** AWS account, using that one key pair.

Usage is attributed per tenant in the `llm_call_log` table, not by giving
each client their own AWS credentials. Every client's traffic is your spend,
and that table is how you bill it back or cap it.

**The IAM policy needs**, at minimum:

```
bedrock:InvokeModel
bedrock:InvokeModelWithResponseStream
```

Model access must also be enabled for the account in the Bedrock console,
**per region** — a correct key without it returns `AccessDeniedException`
rather than an auth error, which sends people looking in the wrong place.

**In production, delete those three lines.** Attach an IAM role to the task,
pod, or instance instead. The AWS credential chain picks the role up with no
code change, and there is then no long-lived secret to leak or rotate. The
config layer treats an explicit key pair as an override of the role, so
leaving both in place quietly disables the role.

### Two Bedrock settings that are easy to get wrong

Both were verified live against this account in `ap-southeast-2`.

**`BEDROCK_MODEL_ID` is an inference profile, not a model name.** Newer
models are reachable only through a cross-region profile, even though the
plain foundation-model id is returned by `ListFoundationModels`:

| Id | Result in ap-southeast-2 |
| --- | --- |
| `claude-opus-5` | 404 — first-party id, never valid on Bedrock |
| `anthropic.claude-opus-5` | 404 — listed as available, still not invokable |
| `au.anthropic.claude-opus-5` | works — inference stays in Australia |
| `global.anthropic.claude-opus-5` | works — routed globally |

`au.` is configured, because this system holds employee HR data and keeping
inference in-region is the safer default. Switch to `global.` if you hit
capacity limits.

**`BEDROCK_API=invoke`.** There are two Bedrock endpoints. `invoke`
(bedrock-runtime InvokeModel) is served in every Bedrock region. `mantle` is
newer and nicer but is **not served in ap-southeast-2** — it answers
`404 the model … does not exist` for every model id, including ones the
account can demonstrably invoke a second later on the other endpoint. That
error reads like a typo in the model name, so it costs an hour if you do not
know to suspect the endpoint.

The `invoke` endpoint also rejects `output_config.format`, so `structured()`
shapes its output with a tool call instead. That is handled inside
`lib/server/bedrock.ts` — callers pass a JSON Schema either way.

---

## Content discovery needs a search provider

Everything else runs on the AWS keys alone. Discovery is the exception:

```bash
BRAVE_SEARCH_API_KEY=      # set one of these three
SERPER_API_KEY=
GOOGLE_CSE_ID=             # with GOOGLE_CSE_KEY
```

Anthropic's hosted `web_search` tool is not available on Bedrock, so the
crawler uses search and fetch functions this codebase implements
(`lib/server/crawler.ts`), driven by the self-coded agent loop. Which is the
better arrangement anyway: the guardrails an administrator configures —
source whitelist, block list — are enforced as `if` statements in the tool
body, where the model cannot argue with them.

**Without a provider, discovery reports that it is unconfigured rather than
falling back to the model's memory.** That is deliberate. This fills a
catalogue an organisation spends training budget against, and a
plausible-sounding course that does not exist is worse than an empty result,
because nobody audits a catalogue that looks full. Every item the crawler
proposes is backed by a page it actually opened.

The fetch tool is the one piece of this system that takes a URL chosen by
the model and dereferences it from inside your network. `npm run
test:crawler` is the suite that keeps that safe — 23 assertions covering
cloud metadata, RFC1918, IPv4-smuggled-in-IPv6, DNS rebinding via a public
name that resolves inward, and the administrator's own source rules. Run it
after touching anything in `crawler.ts`.

---

## First run

```bash
npm install
cp .env.example .env.local
```

Generate the two secrets — note they are **different encodings**, and the
config check will tell you if you swap them:

```bash
# AUTH_SECRET — signs session cookies
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"

# SECRETS_KEY — seals each client's library credentials
node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"
```

Start the infrastructure and migrate:

```bash
docker compose up -d      # Postgres+pgvector, Redis, MinIO
npm run db:migrate
npm run dev               # http://localhost:3100
```

Then confirm the deployment can actually run:

```bash
curl -s localhost:3100/api/health | python3 -m json.tool
```

It returns `200` only when config, database, pgvector, tenant isolation and
Bedrock credentials are all in order; otherwise `503` with the specific
problem named. That endpoint is the fastest way to answer "why isn't this
working" — check it before reading logs.

---

## Losing `SECRETS_KEY`

Every client would have to re-enter their library keys. There is no recovery
path, by design: the key is not derivable from the ciphertext, and the sealed
blobs are bound to both the key and the tenant.

Keep it in a secrets manager. To rotate it, open every `content_source` row
with the old key and re-seal with the new one *before* changing the value —
the envelopes carry a version byte, so a half-finished rotation fails loudly
instead of silently returning garbage to a content connector.

---

## Why there are two database URLs

```bash
DATABASE_URL=postgresql://ascend_app:...@localhost:5432/ascend
DATABASE_ADMIN_URL=postgresql://ascend:...@localhost:5432/ascend
```

This is the single most important line of configuration in the file after
the AWS keys, and it is easy to "simplify" into a security hole.

One database holds every client's data. The wall between them is PostgreSQL
row-level security: each policy compares `tenant_id` against
`current_setting('app.tenant_id')`, and the application sets that per
transaction.

Postgres exempts a table's **owner** from row-level security unless the table
is declared `FORCE ROW LEVEL SECURITY` — and an owner can turn `FORCE` back
off with a single `ALTER TABLE`. So the application connects as `ascend_app`,
which owns nothing, and only `scripts/migrate.mjs` connects as the owner. If
you point both variables at the same role, the app gains the ability to
switch off the tenant boundary at runtime; startup validation reports this
rather than letting it pass.

The same reasoning runs through the code. `withTenant()` opens a transaction
and sets the tenant with `set_config(..., true)` — transaction-local, so it
cannot leak into whoever borrows that pooled connection next. There is no
exported way to run a query without a tenant except `asPlatformAdmin()`,
which is named to be conspicuous in review.

Both properties are tested. `npm run db:test` fails if either breaks, and
`db/test/README.md` explains what each assertion is defending against.

---

## Commands

| Command | What it does |
| --- | --- |
| `npm run dev` | Development server on :3100 |
| `npm run db:migrate` | Apply pending migrations (as the owner) |
| `npm run db:status` | Which migrations are applied, pending, or drifted |
| `npm run db:verify` | Exit non-zero if anything is pending — for CI and deploy gates |
| `npm run db:test` | Tenant-isolation suite against `DATABASE_URL` |
| `npm run test:crawler` | Crawler SSRF and source-rule guardrails (no network keys needed) |
| `npm run typecheck` | `tsc --noEmit` |

A migration that has been edited after being applied is reported as
**drifted** and the runner refuses to continue. The database and the
repository have diverged at that point, and no runner can reconcile them —
it needs a new numbered migration, not an edit to an old one.
