# Moxiv / IntelligentHr — Admin Panel Frontend Spec

> **Paste everything below into ChatGPT.** Suggested opening line:
>
> *"I have an enterprise AI-interviewing admin panel built in Next.js 15 + React 19 + TypeScript + Tailwind + shadcn/ui. The functionality is complete but it looks flat, generic and 'AI-generated dashboard'. Below is the complete inventory of every page, feature, component and design token. Redesign the visual language: give me a specific art direction (colour, typography, spacing, density, elevation, motion, data-viz style), then page-by-page layout improvements. Assume real HR recruiters use this all day for 8 hours. Be opinionated and concrete — exact hex values, exact font stacks, exact spacing scales — not generic advice."*

---

## 1. What the product is

An enterprise AI-interviewing and hiring platform for **Jazz** (a large Pakistani telecom, ~1.58M historical job applicants). It runs autonomous AI interviews: a candidate joins a browser session, an AI avatar asks questions aloud, the candidate answers by voice, and the system evaluates them and produces a scored report with integrity/cheating analysis.

**This spec covers the internal ADMIN panel** (what HR staff and recruiters use), not the candidate-facing interview screens.

**Users:** HR recruiters, hiring managers, TA leads, org admins. Non-technical. They live in this tool all day. They care about speed, scanning lots of rows, and trusting the numbers.

**Scale it must handle:** 1.58M archived candidates, 68 database tables, ~40 admin screens.

---

## 2. Current tech stack

| Layer | Technology |
|---|---|
| Framework | Next.js 15.1.3 (App Router, RSC) |
| UI library | React 19 |
| Language | TypeScript (strict) |
| Styling | Tailwind CSS |
| Components | shadcn/ui (Radix primitives) |
| Icons | lucide-react |
| Charts | Recharts (custom wrappers) |
| Toasts | sonner |
| Data fetching | TanStack Query (react-query) |
| Fonts | Currently default sans (Geist/system) |

---

## 3. Current design tokens (the thing that needs the most help)

All colour is HSL CSS custom properties in `globals.css`, consumed by Tailwind.

```css
/* Canvas & ink — warm stone, not pure grey */
--background:  60 9% 98%;    /* #FAFAF9  page canvas */
--foreground:  20 14% 10%;   /* #1C1917  near-black ink */
--card:         0 0% 100%;   /* #FFFFFF  panels */

/* Primary action = near-black ink (deliberately NOT the brand red) */
--primary:     20 14% 10%;   /* #1C1917 */

/* Brand = Jazz red. Used ONLY for identity: logo, active nav rail,
   section accents. Never a button fill. */
--brand:      349 100% 45%;  /* #E4002B */

/* Semantic — reserved exclusively for DATA, never for chrome */
--success:    160 84% 32%;   /* #059669  hired / pass */
--warning:     32 95% 44%;   /* #D97706  needs review */
--danger:     347 89% 47%;   /* #E11D48  rejected / risk */
--info:       221 83% 53%;   /* #2563EB  in progress */
--ai:         262 83% 58%;   /* #7C3AED  AI / agent activity */

/* Neutrals */
--muted:       60 5% 96%;
--muted-foreground: 25 5% 45%;   /* #78716C */
--border:      20 6% 90%;        /* #E7E5E4 */

/* Geometry & density */
--radius: 0.5rem;      /* 8px corner radius everywhere */
--row-h: 2.25rem;      /* 36px dense table row */
```

**Typography rules currently in place:**
```css
h1 { text-2xl font-semibold tracking-tight }   /* 24px */
h2 { text-base font-semibold tracking-tight }  /* 16px */
h3 { text-sm font-semibold }                   /* 14px */
body { font-feature-settings: "cv11", "ss01" }
/* All tables + [data-numeric] use font-variant-numeric: tabular-nums */
```

**Status pill utility classes:** `.pill` + `.pill-success` / `.pill-warning` / `.pill-danger` / `.pill-info` / `.pill-ai` / `.pill-muted` — all rendered as `bg-{color}/10 text-{color}`, 12px, rounded-md.

**Dark mode:** supported via `.dark` class overrides of the same tokens.

### Known visual problems to fix
1. Looks like a generic shadcn/Tailwind admin template — no distinct identity.
2. Everything is a white card on off-white background — **no visual hierarchy**, all panels have equal weight.
3. Borders do all the work; almost no elevation, depth, or layering.
4. Brand red (#E4002B) is so restricted that the product feels colourless and unbranded.
5. Data-dense tables are visually monotonous — hard to scan 50 rows.
6. Charts are default Recharts styling — generic.
7. No motion/transitions anywhere; state changes are abrupt.
8. Typography is single-weight and flat; no editorial contrast between numbers and labels.
9. Empty states and loading states are plain text, not designed.
10. 40+ nav items in one sidebar = overwhelming.

---

## 4. App shell / global chrome

**Layout:** Fixed left sidebar + sticky top bar + scrolling content area. Route group `(app)` wraps all admin pages.

### Sidebar (`components/layout/sidebar.tsx`)
- Collapsible: 256px expanded ⇄ 68px icon-only (persists choice)
- Logo top-left, links to /dashboard
- Grouped nav with small uppercase section titles
- Active item: brand-red left rail indicator + tinted background
- Collapsed mode shows tooltips on hover
- Supports per-item badges

### Top bar (`components/layout/topbar.tsx`)
- Global search (opens command palette)
- "Create" button (quick-add menu)
- Notifications bell with dropdown panel
- AI Copilot launcher
- Theme toggle (light/dark)
- Profile / avatar menu
- Org/tenant switcher
- Mobile hamburger

### Command palette (`components/layout/command-palette.tsx`)
- ⌘K / Ctrl-K
- Placeholder: "Search jobs, candidates, actions…"
- Grouped results: **Navigate**, **Jobs**, **Candidates**, **Quick actions**, **Preferences**

### Mobile
Separate `mobile-nav.tsx` — sheet/drawer navigation.

---

## 5. Complete navigation map

### Top level
- **Dashboard** — `/dashboard`

### Section: HIRING (the live pipeline)
- **Jobs** — `/jobs`
- **Candidates** — `/candidates`
- **Interviews** — `/interviews`
- **CRM** — `/crm`

### Section: TALENT ARCHIVE (10 years of Workable history, 1.58M people)
- **Overview** — `/workable`
- **All Candidates** — `/workable/candidates`
- **Historical Roles** — `/workable/jobs`
- **Interview History** — `/workable/events`
- **Hiring Trends** — `/workable/analytics`
- **Talent Pool** — `/workable/talent`
- **Source from Archive** — `/workable/sourcing`
- **AI vs Outcome** — `/workable/insights`
- **Recruiters** — `/workable/members`
- **Sync Health** — `/workable/sync`

### Section: INTELLIGENCE
- **Agent Monitoring** — `/agents`
- **Automation** — `/automation`
- **Analytics** — `/analytics`
- **AI Copilot** — `/copilot`

### Section: PLATFORM
- **Organization** — `/organization`
- **Settings** — `/settings`
- **Help Center** — `/help`

### Not in sidebar but exist
- `/integrity` + `/integrity/[sessionId]` — cheating/proctoring center
- `/evaluation` + `/evaluation/[id]` + `/evaluation/compare` — AI scoring reports
- `/profile`, `/onboarding`, `/analytics/workforce`

---

## 6. Page-by-page contents

### 6.1 `/dashboard` — Home
Greeting header, then a grid of panels:
- **Stat cards:** Applied, Interviewed, Hired, Supply, Demand
- **Hiring Funnel** — funnel chart
- **Candidate Pipeline Trends** — area/line trend
- **Today's Interviews** — list
- **Interview Activity Heatmap** — day×hour heatmap
- **Skill Gap Analysis** — radar chart
- **Top Recruiters** — leaderboard
- **Recent Activity** — activity feed

### 6.2 `/jobs` — Job requisitions
- Status filter tabs: **All / Open / Paused / Draft / Filled**
- Table columns: `Role · Location · Status · Applicants · Interviewed · Shortlisted · In archive`
- "In archive" links each role to matching historical Workable applicants
- Add-candidate dialog launcher
- Row → job detail

**Sub-pages:** `/jobs/new`, `/jobs/[id]`, `/jobs/[id]/competencies` (weighted scoring rubric editor), `/jobs/[id]/pipeline` (kanban stages), `/jobs/[id]/[section]`

### 6.3 `/candidates` — Live candidate pipeline
- Search + filter
- Table columns: `Candidate · Role · Stage · Match · Score · Recommendation · Risk`
- **Match** renders as a % + progress bar (or "Not screened" when never evaluated)
- **Recommendation** badge: STRONG_HIRE / HIRE / MAYBE / REJECT (or "Not interviewed")
- **Risk** badge: low / medium / high integrity risk (or "—")
- "Add candidate" dialog: full manual entry — name, email, phone, CNIC, location, current title, company, years experience, source, skills, background/CV paste, plus "send interview invite now" toggle. Returns a copyable invite link.

**Sub-page:** `/candidates/[id]` — full profile, CV data, interview history, scores.

### 6.4 `/interviews` — Interview sessions
- Status tabs: **All / Live / Completed / Evaluating / Abandoned**
- Table columns: `Candidate · Role · Status · Progress · Score · Integrity · Started · Action`
- Progress = answered/total question bar
- Auto-refreshes every 15s for live sessions

**Sub-pages:**
- `/interviews/[id]` — session detail
- `/interviews/[id]/monitor` — **live monitoring** of an in-progress interview
- `/interviews/[id]/transcript` — full Q&A transcript
- `/interviews/schedule` — scheduling

### 6.5 `/crm` — Candidate relationship management
Talent-pool nurturing, communications history, outreach.

### 6.6 `/evaluation` — AI evaluation reports
- Table: `Rank · Candidate · Role · Score · Percentile · Recommendation · Report`
- `/evaluation/[id]` — full report: per-competency scores, per-dimension scores, evidence quotes, overall recommendation + confidence
- `/evaluation/compare` — **side-by-side finalist comparison**

### 6.7 `/integrity` — Integrity / proctoring center
- Panels: **Flagged Sessions**, **Flags by Category**, **Recent Flagged Events**
- Table: `Candidate · Role · Integrity · Flags · Report`
- `/integrity/[sessionId]` — timeline of flag events (tab-switching, multiple faces, gaze-off-screen, paste detection, voice mismatch)

### 6.8 `/analytics` — Hiring analytics
Tabbed: **Overview / Funnel / Sources / Quality / Recruiters / Bias**
- Time to Hire
- Hiring Funnel
- Candidate Pipeline
- Source Effectiveness
- Drop-off Analysis
- Quality of Hire by Department (QoH index)
- Department Performance
- Recruiter Productivity
- Offer Acceptance Rate
- **Selection Rate Parity** (bias/fairness audit)

Sub-page: `/analytics/workforce`

### 6.9 `/agents` — Autonomous AI agent monitoring
Live status of background AI agents (sourcing agent, requisition agent, screening agent), their runs, actions taken, and an activity feed. Has an empty state ("No agents yet").

### 6.10 `/automation` — Workflow builder
Rule-based automation (if candidate scores > X → move to stage Y). `/automation/new` to create.

### 6.11 `/copilot` — AI chat assistant
Chat interface with side panels: **Context**, **Top Candidate**, **Recent Insights**. Can rank candidates, compare finalists, explain evaluations, summarise.

### 6.12 `/organization` — Org admin
Panels: **Departments**, **Permission Matrix** (roles: Admin / Recruiter / Manager / Proctor), **SSO Configuration** + Live Preview, **API Keys**, **Audit Logs** (`Actor · Action · Time · IP`)

### 6.13 `/settings`
Grouped sections:
- **General** — interview languages, default time limit
- **Interview Policies** — auto-disqualify, full-screen enforcement, identity verification, integrity monitoring
- **Security** — enforce SSO, session timeout, IP allowlist
- **Privacy & Data Retention** — candidate data retention, consent forms, privacy notice, data residency
- **Notifications**
- **Subscription**

### 6.14 `/help` — Help center

---

## 7. Talent Archive pages (the 1.58M-record dataset)

### 7.1 `/workable` — Overview
Stat tiles: Candidates, Jobs, Hired, Disqualified, Events, Recruiters.

### 7.2 `/workable/candidates` — Candidate workspace ⭐ most complex screen
**Split-view master/detail** — list on the left, detail pane on the right, so clicking through 20 people never loses your place.

- Stat row (reflects the ACTIVE filter, not the whole table): Matching, Hired, Offered, Rejected
- Sortable table: `Candidate · Role · Stage · Outcome · Source · Applied`
- Server-side pagination, 50/page, all filtering/sorting in SQL
- Detail pane: email, phone, stage, source, applied date, last updated, rejection reason, "Open full profile", "Invite to AI interview"

**Two-tier filter bar** (`components/workable/filter-bar.tsx`):
- Debounced search box (name/email/phone/role)
- **Quick chips:** Hired · Offered · In interview · Silver medallists · Repeat applicants · Rejected
- **"All filters" expandable panel** with server-supplied dropdowns *including counts*: Role, Stage, Stage type, Source, Rejection reason, Year applied; text contains-filters for Name/Email/Phone; date ranges (Applied after/before, Hired after); tri-state toggles (Has email / Has phone / Sourced)
- Active filters shown as individually removable chips + "N matching" count

Sub-page: `/workable/candidates/[id]` — full historical profile.

### 7.3 `/workable/jobs` — Historical roles
### 7.4 `/workable/events` — Interview history (41,702 scheduled events)
### 7.5 `/workable/analytics` — Hiring trends by year/reason
### 7.6 `/workable/talent` — Talent pool
Tabs: **Silver medallists** (nearly-hired), **Repeat applicants**, **Source from history**
### 7.7 `/workable/sourcing` — Source from Archive ⭐ newest feature
Turns dead archive records into live AI interviews.
- Controls: role title, "how far they got" (Anyone who applied / Reached interview), applied-since year
- Stat row: Reachable (have an email), Previously reached interview, Distinct role titles
- Results ordered by how far they progressed previously (offer > interview > applied)
- Multi-select rows with checkboxes, sticky action bar showing "N of M selected", "Select all"
- Pick a Moxiv job → "Invite to AI interview" → bulk-creates candidates + emails invite links
- Result panel: per-person emailed/not-emailed status + copyable invite link, plus per-person failures

### 7.8 `/workable/insights` — AI vs Outcome
Compares Moxiv AI scores against real historical hire/reject outcomes (model validation).
### 7.9 `/workable/members` — Recruiters
### 7.10 `/workable/sync` — Sync Health
Data pipeline status, per-module row counts, last sync times, "Rebuild flat table" action.

---

## 8. Component inventory

### shadcn/ui primitives in use (24)
`avatar · badge · button · card · checkbox · command · dialog · dropdown-menu · input · label · popover · progress · radio-group · scroll-area · select · separator · sheet · skeleton · slider · sonner · switch · table · tabs · textarea · tooltip`

### Custom shared components
| Component | Purpose |
|---|---|
| `stat-card.tsx` | KPI tile |
| `score-ring.tsx` | Circular score gauge |
| `status-badge.tsx` | Status pill |
| `page-header.tsx` | Page title + actions |
| `breadcrumbs.tsx` | Breadcrumb trail |
| `section-card.tsx` | Titled panel wrapper |
| `empty-state.tsx` | Empty placeholder |
| `agent-activity-feed.tsx` | AI agent event stream |
| `user-cell.tsx` | Avatar + name + subtitle table cell |
| `waveform.tsx` | Audio waveform visual |
| `otp-input.tsx` | OTP entry |
| `teams-panel.tsx` | Microsoft Teams integration |
| `aurora-bg.tsx` | Decorative gradient background |

### Chart components (`components/charts/index.tsx`)
`AreaTrend · LineTrend · BarSeries · HiringFunnel · RadarComparison · Heatmap`

---

## 9. Known content problems (fake data still hardcoded)

These are real bugs to note, since they affect how the UI reads:
- `/dashboard` greets **"Good afternoon, Marcus"** — hardcoded fake name (real user is someone else)
- `/copilot` opens with **"Hi Marcus 👋"** — hardcoded
- `/organization` audit log contains invented rows (`"Marcus Lee"`, `JOB-4821`, IP `10.0.4.19`)
- `topbar.tsx` has a hardcoded org list including **"Acme Robotics"**

---

## 10. What I want from the redesign

1. **A distinct art direction** — this must not look like a default shadcn template. Give exact colours, exact font stack, exact type scale.
2. **Real visual hierarchy** — right now every panel is an equal-weight white card. Tell me what should be primary/secondary/tertiary and how to express that.
3. **Better use of the Jazz red (#E4002B)** without making it exhausting or colliding with the semantic risk colours.
4. **Data-dense tables that are genuinely scannable** at 50 rows — zebra? grouping? sticky columns? row hierarchy? micro-visualisations inline?
5. **Distinctive data-viz styling** to replace default Recharts.
6. **Designed empty, loading, and error states.**
7. **Motion and transitions** — what should animate, how fast, with what easing.
8. **Sidebar strategy for 25+ nav items** without overwhelming the user.
9. **Dark mode that is genuinely good**, not just inverted.
10. Keep it **fast and dense** — these are power users doing high-volume work, not a consumer marketing site. No huge hero sections, no wasted whitespace.

**Constraints:** must stay Next.js + Tailwind + shadcn/ui (can restyle/extend components, but not swap the whole component library). Must remain accessible (keyboard nav, contrast). Must work at 1280px minimum width.
