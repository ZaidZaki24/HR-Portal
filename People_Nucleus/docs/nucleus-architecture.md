# Nucleus: how the modules fit together

The target design for joining Talent Acquisition and Performance into one product behind one assistant. The decisions behind it are in `docs/decisions.md` (N-1 to N-14). **Status:** the hub and the contracts below are planned, not built. Parts marked *proposed* are confirmed with the owner before they are built.

## The shape

```
                        browser
                           │  one host, one set of pages
          ┌────────────────┼─────────────────────┐
          ▼                ▼                     ▼
      /  (hub)          /ta                 /performance
   hub-web + Alex    TA web + Alex       Performance web + Alex
          │                │                     │
   /hub/api/v1       /ta/api/v1         /performance/api/v1
     hub-api            TA API           Performance API
  (routes, joins     (own access,        (own access,
   answers; owns      own database)       own database)
   no HR data)
```

- The hub owns no HR data and has no powers over any module.
- Each module keeps its own sign-in, access control, database, audit and deploy. Nothing is shared at runtime and no code is imported across module folders.
- The gateway (OpenShift routes in production, an nginx container in `compose` for development) sends each path prefix to its module. See `docs/api-conventions.md` for addresses.

## Alex has two layers

| Layer | Where | Does |
|---|---|---|
| **Hub Alex** | `/` | Understands the request, decides which module(s) it belongs to, joins the answers into one reply, hands actions to the right page. Has no data of its own and no powers. |
| **Module Alex** | inside each module | Answers questions from its own data under its own rules, and performs actions after the person's confirmation. Keeps exactly the powers it has today. |

The persona (name, voice, tone, what it must never do) is in `docs/alex.md`.

## The three request paths

### 1. A question (information only)

1. The person asks at the hub (typed or spoken after a tap).
2. The hub's router picks the module(s) from each module's published capability list (`capabilities`, below). It sees the question and the lists, never any module data.
3. For each module chosen, the person's own browser session calls that module's read-only `ask`. The module's Alex answers as the signed-in person: same access checks, same audit of sensitive reads. A module the person cannot use answers "no access"; it never reveals more than it would inside the module.
4. Each answer returns as **labelled blocks**: text, a `sensitivity` (`open` or `restricted`, from the module's own data classes), and the module it came from.
5. The hub's composer joins the blocks into one reply with proper grammar. Restricted blocks are inserted **word for word**; the composer works with placeholders for them and the browser puts the exact text in. *Proposed:* this keeps restricted figures out of the hub's AI call altogether.

### 2. An action (anything that changes data)

1. The router picks the module and the page for the action.
2. The hub opens that page (`/ta/...` or `/performance/...`) and passes the request over a **handoff**: written to the browser's `sessionStorage` for that module's page, readable once, valid for 60 seconds, never in the URL. *Proposed.*
3. The module's Alex reads the handoff, prepares the action with its existing powers, and asks the person to confirm exactly as it does today (Performance's confirmation cards, Talent Acquisition's confirmations). The hub never performs or confirms anything.

Capabilities are tagged by risk: `open` (just show the page), `prefill` (open the page with the form filled in, nothing saved), `confirm` (the module's own confirmation step is needed before anything changes).

### 3. A flow across modules

For requests such as "recommend someone from my team whose goals are X for open post Y":

- Flows are **declared in a registry** (`Hub/` config, reviewed like code): the modules involved, the direction, and exactly which fields move.
- The first module answers as the person; only the declared fields go to the second, **signed, single-use and short-lived**. The second module checks them and uses them once.
- The step is **recorded in both modules**' own audit. The employee concerned is **not notified**.
- A flow may run the other way if a task needs it.

The first flow to build is "a good fit from my team for an open role" (Performance goals → Talent Acquisition role).

## Contracts (proposed)

**`GET /<module>/api/v1/alex/capabilities`** returns, for the signed-in person only, a list of `{ id, title, description, page, risk }` with `risk` = `open` | `prefill` | `confirm`. Metadata, never data. The hub's router prompt is built from these lists (cached).

**`POST /<module>/api/v1/alex/ask`** takes `{ question, context? }` and returns `{ blocks: [{ text, sensitivity, source }], answered: bool }`. It never changes data and never returns more than the module's own pages would show that person.

**The router** is a model call at the hub with structured output: `{ modules: [...], kind: "question" | "action" | "flow" | "unclear", capability?, flow? }`. It is tested against a set of 200+ made-up requests (right module, no module, two modules, injection attempts, requests for another person's data). The model choice (a larger model or a smaller, cheaper one) is decided by that evaluation.

## Identity

- **Today:** each module has its own sign-in. Performance has development sign-in only; Talent Acquisition has Entra and the emailed one-time code.
- **Hub, interim:** a development person picker, available only when the hub runs in development (it refuses to start with it in a deployed environment).
- **Target:** Microsoft Entra single sign-on for the hub, then each module's session established for the same person. This needs Technology to register the hub's application in Entra and to give OpenShift path routes (see `docs/decisions.md`, Open).

## Security rules that carry over

- Performance's "never broken" rules still bind any code that touches its data: no AI in the pay path, ratings and pay hidden until the CPO's release date (asking through the hub changes nothing), every sensitive read audited.
- No module ever receives another module's session or database credentials. The hub never holds a module's session either: the browser calls each module directly.
- Prompt-injection tests and leak tests (restricted text in an unrelated reply, a module answering for someone else) are part of the build, not an afterthought.
- Hub logs keep routing decisions and module names, not question text with personal data (to confirm with the owner when the hub is built).

## Build order

Each step is one pull request, checked by CI, and nothing is merged without the owner's word.

| # | Step |
|---|---|
| 1 | Docs: this file, `docs/decisions.md`, `docs/api-conventions.md`, `docs/alex.md`, the root `CLAUDE.md`, Performance's decisions A-323 to A-326 |
| 2 | Performance: the wake word is removed |
| 3 | Talent Acquisition: tap to talk only |
| 4 | Performance: "Athena" becomes "Alex", "Nexus" becomes "Nucleus", "Jazzy" goes |
| 5 | Talent Acquisition: its API moves to `/api/v1` with a route-convention test |
| 6 | The `Hub/` module: web and API scaffolding, development gateway, CI |
| 7 | Pages move to `/ta` and `/performance` (`basePath`, hard-coded paths, cookies, CSP) |
| 8 | Each module's `capabilities` and `ask` |
| 9 | The router and the composer, with the evaluation set |
| 10 | The handoff and actions |
| 11 | The first flow |
| 12 | Sign-in: the development picker, then Entra when Technology is ready |
| 13 | A security pass |
| 14 | Release preparation, cut-over and rollback |
| 15 | Optional: one folder layout across modules (asked again first, N-14) |
