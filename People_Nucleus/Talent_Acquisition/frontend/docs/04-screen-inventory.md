# MOXIV Enterprise — Screen Inventory

Legend: **[P]** page · **[V]** view/tab · **[D]** drawer/dialog/sheet · **[W]** wizard step

## 1. Authentication `(auth)`
- [P] Landing / Marketing
- [P] Login · [P] Signup · [P] Forgot Password · [P] Reset Password
- [P] OTP Verification · [P] Two-Factor (2FA) · [P] SSO Login · [P] Organization Login (subdomain)
- [P] Invitation Acceptance

## 2. Onboarding `(onboarding)`
- [W] Welcome · [W] Organization Profile · [W] Brand Upload · [W] Departments
- [W] Roles · [W] Permissions · [W] Invite Users · [W] Review & Complete

## 3. Executive Dashboard `/dashboard`
- [P] Dashboard with: KPI cards, Hiring Funnel, Pipeline snapshot, Today's/Upcoming Interviews,
  Open Jobs, Top Recruiters, Candidate Trends, Time-to-Hire, Offer Acceptance, Skill-Gap widget,
  Recent Activity, Quick Actions, AI Insights widget, heatmap.

## 4. Job Management `/jobs`
- [V] List · [V] Kanban · [V] Calendar
- [P] Job Detail shell → tabs: Overview · Candidates · Competencies · Interview · Pipeline · Offer · Documents · Analytics
- [P] Create Job (stepper) · [P] Edit Job
- [D/P] Competency Builder · JD Builder · Rubric Editor · Question Strategy · Interview Settings
- [P] Pipeline Configuration (DnD) · [P] Offer Templates · [V] Documents

## 5. Candidate CRM `/candidates` `/crm`
- [P] Candidate Directory (table + filters + saved views)
- [P] Candidate Profile shell → tabs: Overview · Timeline · Evaluation · Interviews · Communication · Documents · Activity
- [V] Email History · [V] WhatsApp/SMS thread · [D] Compose message
- [V] Notes · [D] Tag manager · [V] Documents
- [D] Resume Viewer · [D] GitHub Preview · [D] LinkedIn Preview · [D] Portfolio Preview
- [P] CRM Pipeline board (per-stage communication hub)

## 6. AI Interview `(interview)`
- [P] Waiting Room · [P] Device Check (camera / mic) · [P] Identity Verification · [P] Instructions & Consent
- [P] Live Interview: AI avatar stage, question, live transcript, timer, progress, voice viz, adaptive status
- [P] Interview Complete

## 7. AI Avatar (config + runtime)
- [component] Avatar stage: talking animation, waveform, emotion indicator, language switch
- [P] Avatar Settings (voice, persona, language) — under Job → Interview settings & Org settings

## 8. Live Monitoring `/interviews/[id]/monitor`
- [P] Recruiter live monitor: candidate camera, integrity alerts feed, timeline,
  multi-face / window-switch / noise indicators, device status, live transcript, confidence score.

## 9. Evaluation Center `/evaluation`
- [P] Evaluation list (by job / candidate)
- [P] Candidate Report: overall score, competency radar, evidence panel, transcript, highlights,
  strengths, weaknesses, risk analysis, recommendation, [D] Export PDF.

## 10. Comparison `/evaluation/compare`
- [P] Compare Candidates: split-screen, radar overlay, transcript compare, skill compare,
  ranking table, decision matrix.

## 11. Integrity Center `/integrity`
- [P] Fraud Dashboard · [V] Identity Verification · [V] Timeline · [V] Flagged Events
- [V] Behavior Analysis · [V] Environment Analysis · [V] Device Analysis · [P] Final Integrity Report

## 12. Automation `/automation`
- [P] Automations list · [P] Workflow Builder (React Flow canvas: triggers, conditions, actions)
- [D] Node config panels · [D] Run history

## 13. Analytics `/analytics`
- [P] Executive · Hiring Funnel · Recruiter Performance · Department · Quality of Hire ·
  Bias Monitoring · Source Analysis · Drop-off · Time-to-Hire · Offer Rate (tabbed / sub-routes).

## 14. AI Recruiter Copilot `/copilot`
- [P] Chat interface: message stream, suggested prompts, context panel, candidate summary cards,
  AI insights, voice mode.

## 15. Workforce Intelligence `/analytics/workforce`
- [P] Skill Heatmap · Succession Planning · Internal Mobility · Talent Matrix · Org Skill Graph.

## 16. Multi-Tenant Admin `/organization`
- [V] Organizations · Users · Roles · Permissions · Departments · Audit Logs · Domains · Branding.

## 17. White-Label `/organization/branding`
- [P] Theme Builder (logo, colors, live preview) · Email Templates · Certificates · Reports.

## 18. Integrations `/organization/integrations`
- [P] Integrations catalog · [D] connect panels for SAP, Oracle, Workday, Greenhouse, Lever,
  BambooHR, Slack, Zoom, Google Meet, Teams, Calendar · [P] Webhooks · [P] API Keys.

## 19. Settings `/settings`
- [V] General · Security · Privacy · Languages · Interview Policies · Retention · Notifications ·
  Billing · Subscription.

## 20. Help Center `/help`
- [P] Knowledge Base · [P] Article · [P] Documentation · [P] Support Tickets · [P] Ticket detail ·
  [P] Tutorials · [P] Contact.

## Universal states (implemented for every list/detail)
Loading (skeleton) · Empty · Error · Success toast · Permission-denied · Not-found.
