# MOXIV Enterprise — Navigation Map

## Global Chrome (present on every authenticated app screen)

```
┌──────────────────────────────────────────────────────────────────────────────┐
│ TOP BAR                                                                        │
│  [Org Switcher ▾]  [ Global Search  ⌘K ]  [✦ AI]   [＋ Create ▾] [◑] [🔔] [👤]│
├───────────┬──────────────────────────────────────────────────────────────────┤
│ SIDEBAR   │  BREADCRUMBS  ›  Page                                              │
│ (rail /   │  ┌────────────────────────────────────────────────────────────┐  │
│  expanded)│  │ PAGE HEADER: title · subtitle · [filters] [actions]         │  │
│           │  ├────────────────────────────────────────────────────────────┤  │
│ Dashboard │  │ CONTENT (stats · charts · tables · detail shells)           │  │
│ Jobs      │  │                                                            │  │
│ Candidates│  │                                                            │  │
│ Interviews│  │                                                            │  │
│ AI Eval   │  │                                                            │  │
│ Integrity │  │                                                            │  │
│ CRM       │  │                                                            │  │
│ Automation│  │                                                            │  │
│ Analytics │  │                                                            │  │
│ Copilot   │  │                                                            │  │
│ Org       │  │                                                            │  │
│ Settings  │  └────────────────────────────────────────────────────────────┘  │
│ ───────   │                                                                    │
│ Help      │                                                                    │
│ 👤 Profile│                                                                    │
└───────────┴──────────────────────────────────────────────────────────────────┘
```

## Primary Sidebar Destinations

| Icon | Label | Route | Notes |
|------|-------|-------|-------|
| LayoutDashboard | Dashboard | `/dashboard` | Executive command center |
| Briefcase | Jobs | `/jobs` | List / Kanban / Calendar; → job detail & builders |
| Users | Candidates | `/candidates` | Directory → profile shell |
| Video | Interviews | `/interviews` | Sessions, live monitoring, schedule |
| Sparkles | AI Evaluation | `/evaluation` | Reports, comparison, decision |
| ShieldCheck | Integrity Center | `/integrity` | Fraud dashboard, reports |
| Contact | CRM | `/crm` | Comms hub, pipelines per candidate |
| Workflow | Automation | `/automation` | Visual workflow builder |
| BarChart3 | Analytics | `/analytics` | Dashboards & talent intelligence |
| Bot | AI Copilot | `/copilot` | Natural-language assistant |
| Building2 | Organization | `/organization` | Tenant admin, users, roles, branding |
| Settings | Settings | `/settings` | General, security, billing… |
| — divider — | | | |
| LifeBuoy | Help Center | `/help` | KB, tickets, tutorials |
| Avatar | Profile | `/profile` | User account |

## Route Contexts (3 shells)

1. **Marketing/Auth shell** `(auth)` — landing, login, signup, SSO, OTP, reset, invite. No sidebar.
2. **App shell** `(app)` — everything above. Sidebar + top bar.
3. **Interview shell** `(interview)` — candidate-facing full-screen interview experience. Minimal chrome,
   no sidebar (waiting room → device checks → identity → live interview → complete).
4. **Onboarding shell** `(onboarding)` — org setup wizard, focused stepper, no sidebar.

## Cross-navigation edges (key deep links)

- Dashboard KPI card → filtered list (e.g. "Open Jobs" → `/jobs?status=open`).
- Job detail "Candidates" tab → `/candidates?job=<id>`.
- Candidate profile "Interview" → `/interviews/<sessionId>` → "Evaluation" → `/evaluation/<id>`.
- Evaluation report evidence chip → transcript moment (`/interviews/<id>/transcript#t=632`).
- Integrity alert → session live monitor / integrity report.
- Copilot answer ("top 5 backend engineers") → deep-links into filtered candidate list & comparison.
- Command palette → any of the above by fuzzy search.
