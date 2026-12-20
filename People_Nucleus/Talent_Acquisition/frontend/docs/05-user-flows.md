# MOXIV Enterprise — Core User Flows

### F1 — Org Onboarding (Admin: David)
Invite/Signup → Verify email (OTP) → Onboarding wizard: Org profile → Brand upload → Departments →
Roles → Permissions → Invite users → Review → **Dashboard (empty state → "Create your first job")**.

### F2 — Create a Requisition (Recruiter: Marcus)
Jobs → Create Job → Core details → **JD Builder** (HR-authored) → **Competency Builder** (add
competencies, sub-competencies, weights, thresholds) → **Rubric Editor** → **Question Strategy**
(adaptive settings) → **Interview Settings** (avatar persona, structure, language) → **Pipeline**
(DnD stages) → Offer template & docs → Publish → job appears in List/Kanban.

### F3 — Candidate applies & is screened
Candidate submits CV (external) → Resume parsed → appears in Job → Candidates with Resume Match /
Job Match / Skill Gap / Risk Flags → Recruiter reviews profile → moves stage / sends interview invite.

### F4 — Candidate takes the AI interview (Candidate: Aisha)
Invite link → Waiting Room → Consent & instructions → Device Check (camera/mic) → Identity
Verification (ID/face/OTP) → Live Interview (avatar asks adaptive questions; live transcript, timer,
progress; integrity monitored) → Interview Complete → thank-you.

### F5 — Live proctoring (Proctor: Sofia)
Interviews → live sessions → open Live Monitor → watch camera + alerts feed + timeline +
confidence score → add review note on a flagged event (never auto-reject).

### F6 — Evaluate & decide (Recruiter + Hiring Manager)
Session completes → Evaluation generated → Candidate Report (radar, evidence, strengths/risks,
recommendation, percentile vs pool) → click evidence chip → jump to transcript moment → decide
(advance / reject / offer) → optionally **Compare** finalists (split-screen + decision matrix).

### F7 — Integrity review
Integrity alert notification → Integrity Center → Flagged Events → open Final Integrity Report
(identity outcome, timeline, device/screen/environment summary, integrity score) → add notes →
attach to hiring decision.

### F8 — Automate the pipeline (Recruiter/Ops)
Automation → New workflow → Trigger (e.g. "evaluation score ≥ 80") → Condition → Action
(auto-shortlist / notify recruiter / trigger onboarding) → activate → monitor run history.

### F9 — Ask the Copilot (any decision-maker)
Copilot → "Show me the top five backend engineers" → ranked candidate cards → "Compare Alice and
Bob" → comparison view → "Why was Candidate X recommended?" → evidence-linked explanation.

### F10 — Executive review (Exec: Priya)
Dashboard → Analytics → Quality of Hire / Time to Hire / Bias Monitoring → export board report.

### F11 — Configure the platform (Admin)
Organization → Users/Roles/Permissions · Branding (Theme Builder + live preview) ·
Integrations (connect Workday/Slack/Zoom, Webhooks, API Keys) · Settings (security, retention, billing).

## Empty / error / loading behavior (applies to all flows)
- **Empty:** purposeful illustration + one primary CTA that starts the relevant flow.
- **Loading:** skeletons matching final layout (never spinners on full pages).
- **Error:** inline recoverable message + retry; destructive/irreversible actions confirm first.
- **Success:** toast + optimistic UI where safe.
