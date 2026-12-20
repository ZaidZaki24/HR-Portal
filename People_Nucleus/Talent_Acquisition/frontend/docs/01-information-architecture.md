# MOXIV Enterprise — Information Architecture

> AI-driven technical interviewing & hiring operating system. This document defines the
> conceptual model, domain entities, and how information is grouped and surfaced across the product.

## 1. Product Pillars

The product is organized around one continuous mechanism (CV → Interview → Evidence → Decision).
The IA maps that mechanism to eight functional pillars:

| # | Pillar | Purpose | Primary Users |
|---|--------|---------|---------------|
| 1 | **Command Center** | At-a-glance state of hiring across the org | Execs, HR Directors |
| 2 | **Requisition & Design** | Define roles, competencies, rubrics, pipelines | Recruiters, Hiring Managers |
| 3 | **Talent (CRM)** | Every candidate as a durable record | Recruiters, Coordinators |
| 4 | **Interview Delivery** | The live AI-avatar interview + monitoring | Candidates, Proctors |
| 5 | **Intelligence & Evaluation** | Turn transcripts into evidence-based decisions | Recruiters, Hiring Managers |
| 6 | **Integrity & Trust** | Detect & report interview fraud | Proctors, Compliance |
| 7 | **Automation & Analytics** | Orchestrate the pipeline, measure outcomes | Ops, Leadership |
| 8 | **Platform & Governance** | Tenancy, roles, branding, integrations, settings | Admins, IT |

## 2. Domain Entity Model

```
Organization (Tenant)
├── Users ── Roles ── Permissions
├── Departments
├── Branding / White-label config
├── Integrations (ATS, comms, calendar)
├── Jobs (Requisitions)
│   ├── Job Description (HR-authored)
│   ├── Competency Framework ── Competencies ── Sub-competencies (weight, threshold, rubric)
│   ├── Interview Config (structure, avatar persona, adaptive settings)
│   ├── Pipeline (stages)
│   ├── Offer Template + Documents
│   └── Applications ──┐
│                      │
Candidate ─────────────┘ (a Candidate has many Applications across Jobs)
├── Profile (parsed CV: skills, experience, education, projects, certs, gaps)
├── Derived Insights (resume match, job match, skill gap, risk flags)
├── Communications (email / SMS / WhatsApp)
├── Documents
└── Interview Session(s)
    ├── Device / Identity checks
    ├── Transcript + Timeline
    ├── Integrity Signals (identity, device, screen, environment, behavioral)
    ├── Integrity Report (score + flagged events)
    └── Evaluation
        ├── Per-answer scores (multi-dimensional)
        ├── Competency scores + evidence tags
        ├── Relative/percentile ranking (within job pool)
        └── Recommendation + Report (executive summary, strengths, risks)
```

## 3. Information Grouping Principles

- **Object → Aspect navigation.** Every core object (Job, Candidate, Interview) has a detail
  shell with tabs for its aspects (Overview, Evaluation, Integrity, Comms, Documents…). Users
  drill *into* an object, never lose it.
- **Evidence over verdicts.** Any score/flag is one click from the transcript moment that justifies it.
- **Global vs. contextual actions.** Global create/search live in the top bar & command palette;
  object-specific actions live in the object header.
- **Progressive disclosure.** Lists → summary cards → full detail. Advanced config (rubrics,
  automation, white-label) is behind explicit "builder" surfaces, not on primary pages.
- **Relative context everywhere.** Candidate scores always shown against the job pool (percentile/rank).

## 4. Navigation Hierarchy (3 levels max to any screen)

1. **Primary** — persistent left sidebar (12 destinations + profile).
2. **Secondary** — in-page tabs on object detail shells & multi-view sections (List/Kanban/Calendar).
3. **Tertiary** — drawers, sheets, modals, command palette (never a full navigation away from context).

## 5. Cross-cutting Systems

- **Command Palette (⌘K)** — jump to any object/screen/action.
- **Global + AI Search** — keyword search vs. natural-language Copilot query.
- **Notifications** — pipeline events, interview completion, integrity alerts.
- **Quick Create (⌘N)** — Job, Candidate, Interview invite, Automation.
- **Org Switcher** — multi-tenant context switch (super-admin / multi-org users).
- **Theme** — light / dark professional themes, persisted per user.
