# MOXIV Enterprise — User Personas

Six primary personas drive the design. Each screen is validated against "what does this persona
need to decide or do here?"

---

### 1. Priya Raman — VP of Talent Acquisition (Executive Buyer)
- **Org:** Global fintech, 12,000 employees. Owns hiring strategy & budget.
- **Goals:** See hiring health at a glance; prove quality-of-hire and reduce time-to-hire; defend
  fairness/bias posture to the board.
- **Frustrations:** Fragmented dashboards; can't trust AI scores without evidence; no ROI story.
- **Uses:** Executive Dashboard, Analytics, Bias Monitoring, Workforce Intelligence.
- **Design implications:** Dense-but-calm KPI surfaces, trends, exportable board-ready views.

### 2. Marcus Lee — Senior Technical Recruiter (Power User / Daily Driver)
- **Org:** Runs 20–30 open reqs simultaneously.
- **Goals:** Move candidates through the pipeline fast; find the best 5 quickly; write great JDs;
  make defensible decisions.
- **Frustrations:** Manual screening; context-switching; re-reading transcripts.
- **Uses:** Jobs, Candidate CRM, Evaluation Center, Comparison, Copilot, Automation.
- **Design implications:** Keyboard-first, bulk actions, saved views, command palette, fast tables.

### 3. Dr. Elena Voss — Hiring Manager (Decision Maker)
- **Org:** Engineering director; interviews for her own team.
- **Goals:** Trust the shortlist; understand *why* a candidate scored well on the competencies she
  cares about; compare finalists side-by-side.
- **Frustrations:** Doesn't live in the ATS; needs signal, not noise; limited time.
- **Uses:** Candidate Report, Comparison, Competency radar, shared review links.
- **Design implications:** Digestible reports, evidence links, minimal training required.

### 4. Sofia Alvarez — Interview Proctor / Compliance Analyst
- **Goals:** Review flagged sessions, adjudicate integrity signals, keep audit trail.
- **Frustrations:** False positives; no timeline correlation; unclear severity.
- **Uses:** Live Monitoring, Integrity Center, Integrity Report, Audit Logs.
- **Design implications:** Signal severity system, event timelines, review/notes workflow, never auto-reject.

### 5. Aisha Khan — Candidate (External, high-stakes)
- **Goals:** A fair, low-friction, professional interview; know what's expected; not feel surveilled.
- **Frustrations:** Device setup failures; unclear instructions; anxiety.
- **Uses:** Waiting room, device/identity checks, avatar interview, completion.
- **Design implications:** Calm, reassuring, accessible, mobile-capable, clear consent & progress.

### 6. David Chen — Platform / IT Admin (Governance)
- **Goals:** Provision users & roles; enforce SSO, retention, data residency; wire integrations & branding.
- **Frustrations:** Weak RBAC; no audit; manual onboarding.
- **Uses:** Multi-tenant Admin, Roles/Permissions, Integrations, White-label, Settings, Audit Logs.
- **Design implications:** Powerful config with guardrails, previews, and change history.

---

## Persona → Access (RBAC summary)

| Area | Exec | Recruiter | Hiring Mgr | Proctor | Candidate | Admin |
|------|:---:|:---:|:---:|:---:|:---:|:---:|
| Executive Dashboard | ● | ● | ◐ | – | – | ● |
| Jobs & Design | ◐ | ● | ◐ | – | – | ● |
| Candidate CRM | ◐ | ● | ◐ | – | – | ● |
| Interview Delivery | – | ◐ | – | ● | ● | ◐ |
| Evaluation & Comparison | ● | ● | ● | – | – | ◐ |
| Integrity Center | ◐ | ◐ | – | ● | – | ● |
| Automation | – | ● | – | – | – | ● |
| Analytics | ● | ● | ◐ | – | – | ● |
| Copilot | ● | ● | ● | – | – | ● |
| Admin / White-label / Integrations / Settings | – | – | – | – | – | ● |

● full · ◐ scoped/read-only · – none
